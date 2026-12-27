/**
 * United Kingdom tax report (Epic E55 — TGLA-356): Capital Gains Tax on shares, funds, cryptoassets and personal
 * possessions, and income tax on dividends, interest and crypto rewards. Pure: the same journal, profile and registry
 * entry always give the same report.
 *
 * - Shares, funds, cryptoassets and personal possessions: one pool per asset across every taxable account, disposals
 *   matched by the same-day, 30-day and Section 104 rules (`movements.ts`, `capital.ts`).
 * - ISA, Lifetime ISA and SIPP: exempt, listed apart. A French PEA or brokerage account held by a UK resident is
 *   taxable like a General Investment Account; a French life-insurance or PER contract has its own regime and is
 *   flagged rather than guessed.
 * - Days lived abroad: foreign income, rewards and sales of these days are listed, not taxed (ITTOIA 2005, s. 368;
 *   TCGA 1992, ss. 1A, 1G). British income still is.
 * - Every amount is converted to pounds at the rate of the operation's day.
 */
import type { FiscalConfidence, UkTaxProfile, WrapperType } from '../../../../types/types.backend';
import { resolveGrossValue, resolveQuantity } from '../../../portfolio/positionLedger';
import { taxYearWindow } from '../../core/taxYear';
import { AnomalyLog, confidenceOf } from '../../engine/anomalies';
import { countsForTax, explicitQuantity } from '../../engine/cryptoRows';
import { earnedIncomeTotal, type EarnedIncomeYear } from '../../engine/earnedIncome';
import {
    TAX_ENGINE_VERSION,
    measureQuality,
    round2,
    type CalcStep,
    type FormBox,
    type FormSheet,
    type TaxFigure,
    type TaxLine,
    type TaxReport,
    type TaxSection,
} from '../../engine/report';
import {
    convertToCurrency,
    dayOf,
    enrich,
    fxMissing,
    isLendingHolding,
    unclassifiedDisposals,
    type EnrichedTransaction,
    type TaxComputationInput,
} from '../../engine/transactions';
import { withholdingByIncome } from '../../engine/withholding';
import { getRegistryInfo, resolveRegistryEntry } from '../../registry/loadRegistry';
import type { UkRegistryEntry } from '../../registry/schema';
import { capitalKindOf, isBritish, meaningsOf, nameOf, symbolOf, ukCapital, type CapitalLine } from './capital';
import { isCoin } from './movements';
import { residentOn } from '../../household/household';
import { capitalGainsTax, cgtRateChange } from './capitalGainsTax';
import { foreignPages, needsForeignPages } from './foreignPages';
import { formUrl } from './pages';
import { computeUkIncomeTax, isScottish } from './taxBands';

export interface UkComputeOptions {
    taxYear: string;
    profile: UkTaxProfile;
    /** england, wales, northern_ireland, scotland */
    nation?: string | null;
    /**
     * Pay, benefits and pensions of the year (TGLA-374). Absent: the profile's single figure is taken as known (older
     * callers and tests). Present but unknown: nothing is assumed, the report says the income is missing.
     */
    earnedIncome?: EarnedIncomeYear;
    /** Taxable profit of the businesses, when there are some: a loss is negative (TGLA-413) */
    businessProfit?: number;
}

type Treatment = 'exempt' | 'taxable' | 'complex';

/** How a UK resident's account is taxed. */
export function ukWrapperTreatment(wrapper: WrapperType | undefined): Treatment {
    switch (wrapper) {
        case 'ISA':
        case 'LISA':
        case 'SIPP':
            return 'exempt';
        case 'ASSURANCE_VIE':
        case 'PER':
            return 'complex';
        default:
            return 'taxable';
    }
}

const REWARD_SUBTYPES = new Set(['STAKING_REWARD', 'AIRDROP', 'MINING_REWARD']);

/** Box of the main return each kind of income adds up in. */
const INCOME_BOXES: Readonly<Record<string, string>> = {
    ukMiscIncome: 'other_taxable_income',
    ukForeignDividend: 'foreign_dividends_small',
    ukFundDividend: 'other_dividends',
    ukDividend: 'uk_dividends',
    ukForeignInterest: 'foreign_interest_small',
    ukInterest: 'uk_interest_untaxed',
};

const worst = (values: FiscalConfidence[]): FiscalConfidence => {
    if (values.includes('insufficient_data')) return 'insufficient_data';
    if (values.includes('complex')) return 'complex';
    if (values.includes('estimated')) return 'estimated';
    return 'determined';
};

/** What each kind of income adds up in, and whether it comes from abroad: coins are held where their owner lives */
const INCOME_NATURES = {
    ukMiscIncome: ['misc', true],
    ukForeignDividend: ['foreignDividends', true],
    ukFundDividend: ['ukFundDividends', false],
    ukDividend: ['ukDividends', false],
    ukForeignInterest: ['foreignInterest', true],
    ukInterest: ['ukInterest', false],
} as const;

/** Dividends of UK companies go in SA100 box 4, of UK funds in box 5, the others are foreign income. */
function dividendOrigin(tx: EnrichedTransaction): 'uk' | 'ukFund' | 'foreign' {
    if (!isBritish(tx)) return 'foreign';
    return tx.instrument?.type === 'etf' || tx.instrument?.type === 'fund' ? 'ukFund' : 'uk';
}

const isForeignInstitution = (tx: EnrichedTransaction): boolean => {
    const country = tx.institute?.country?.toUpperCase();
    return Boolean(country) && country !== 'GB' && country !== 'UK';
};

export function computeUkReport(input: TaxComputationInput, options: UkComputeOptions): TaxReport {
    const resolved = resolveRegistryEntry('UK', options.taxYear);
    const window = taxYearWindow('UK', options.taxYear);
    const registry = getRegistryInfo('UK', options.taxYear);
    if (!resolved || !window || !registry) throw new Error(`No UK tax rules for ${options.taxYear}`);
    const entry: UkRegistryEntry = resolved.entry;
    const params = entry.params;
    const inYear = (date: string): boolean => dayOf(date) >= window.start && dayOf(date) <= window.end;

    const anomalies = new AnomalyLog();
    if (resolved.carriedOver) anomalies.add('ratesCarriedOver', 'info', { params: { year: entry.taxYear } });
    const { residence } = options.profile;
    const abroad = residence?.status === 'abroad';
    const earnedKnown = options.earnedIncome ? options.earnedIncome.known || options.businessProfit !== undefined : true;
    const earnedIncome = Math.max(0, (options.earnedIncome ? earnedIncomeTotal(options.earnedIncome) : options.profile.otherTaxableIncome) + (options.businessProfit ?? 0));
    if (!earnedKnown) anomalies.add('earnedIncomeMissing', 'warning', { params: { year: options.taxYear } });
    else if (options.earnedIncome?.estimated) anomalies.add('earnedIncomeEstimated', 'info');

    const rows = convertToCurrency(enrich(input), 'GBP', input.rateLookup).filter(countsForTax);
    const unclassified = unclassifiedDisposals(rows, inYear);
    if (unclassified.length > 0) anomalies.add('taxClassUnknown', 'warning', { ids: unclassified });
    const treatmentOf = (tx: EnrichedTransaction): Treatment => ukWrapperTreatment(tx.resolvedWrapperType);

    // ---- Capital: one pool per asset across the taxable accounts ----
    const windowDays = params.capitalGains.bedAndBreakfastWindow.value;
    const rateChange = cgtRateChange(params);
    const capital = ukCapital(rows.filter(tx => treatmentOf(tx) === 'taxable' && capitalKindOf(tx) !== null), {
        inYear, windowDays, priceAt: input.cryptoPriceAt, chattels: params.chattels, rateChange, anomalies,
    });
    /** Outside the days lived in the country, a line is shown and not taxed */
    const untaxed = (line: TaxLine): boolean => !residentOn(residence, line.date);
    const leftOut = <T extends TaxLine>(line: T): T => (untaxed(line) ? { ...line, kind: 'exempt', result: 0, noteKey: 'ukNotResident' } : line);
    // A sale of property has its own return, wherever its owner lives
    const capitalLines = capital.lines.map(line => (line.capitalKind === 'property' || line.kind === 'exempt' ? line : leftOut(line)));

    // ---- Income ----
    const incomeLines: TaxLine[] = [];
    const wrapperLines: TaxLine[] = [];
    const totals = { ukDividends: 0, ukFundDividends: 0, foreignDividends: 0, ukInterest: 0, foreignInterest: 0, misc: 0, withholding: 0 };
    const complexWrapperRows: string[] = [];
    const withheld = withholdingByIncome(rows);

    for (const tx of rows) {
        if (!inYear(tx.transactionDate)) continue;
        const isIncome = tx.type === 'INCOME' || tx.subType === 'DIVIDEND' || tx.subType === 'INTEREST';
        const treatment = treatmentOf(tx);
        if (treatment !== 'taxable') {
            if (isIncome || tx.type === 'SELL') {
                if (treatment === 'complex') complexWrapperRows.push(tx.id);
                const amount = isIncome ? parseFloat(tx.amountPrimary || '0') : resolveGrossValue(tx, resolveQuantity(tx));
                wrapperLines.push({
                    id: `wrapper-${tx.id}`,
                    transactionIds: [tx.id],
                    date: dayOf(tx.transactionDate),
                    symbol: symbolOf(tx),
                    name: nameOf(tx),
                    accountId: tx.accountId,
                    kind: treatment === 'exempt' ? 'exempt' : isIncome ? 'income' : 'disposal',
                    proceeds: round2(amount),
                    cost: 0,
                    fees: 0,
                    result: 0,
                    confidence: treatment === 'exempt' ? 'determined' : 'complex',
                    steps: [],
                    missing: [],
                    noteKey: treatment === 'exempt' ? `ukWrapper${tx.resolvedWrapperType}` : 'ukForeignWrapper',
                });
            }
            continue;
        }
        if (!isIncome || capitalKindOf(tx) === 'chattel') continue;
        // Coins received as a reward are worth what `ukCapital` says; a reward paid in money is read here
        if (isCoin(tx) && explicitQuantity(tx) > 0) continue;
        const amount = parseFloat(tx.amountPrimary || '0');
        if (!Number.isFinite(amount) || amount === 0) continue;
        const withholding = (Math.abs(parseFloat(tx.taxAmount || '0')) || 0) + (withheld.get(tx.id) ?? 0);
        const isReward = (tx.subType && REWARD_SUBTYPES.has(tx.subType)) || isCoin(tx);
        const isDividend = !isReward && !isLendingHolding(tx.instrument) && (tx.subType === 'DIVIDEND' || /dividend/i.test(tx.rawType ?? '')
            || (tx.subType !== 'INTEREST' && ['stock', 'etf', 'fund'].includes(tx.instrument?.type ?? '')));
        const origin = dividendOrigin(tx);
        const noteKey = isReward ? 'ukMiscIncome'
            : isDividend ? (origin === 'foreign' ? 'ukForeignDividend' : origin === 'ukFund' ? 'ukFundDividend' : 'ukDividend')
                : isForeignInstitution(tx) ? 'ukForeignInterest' : 'ukInterest';
        const [total, fromAbroad] = INCOME_NATURES[noteKey];
        const taxed = !fromAbroad || residentOn(residence, dayOf(tx.transactionDate));
        if (taxed) totals[total] += amount;
        if (taxed) totals.withholding += withholding;
        const missing = fxMissing(tx);
        anomalies.addDoubts(missing, meaningsOf(tx), { ids: [tx.id], symbols: [symbolOf(tx)] });
        incomeLines.push({
            id: `income-${tx.id}`,
            transactionIds: [tx.id],
            date: dayOf(tx.transactionDate),
            symbol: symbolOf(tx),
            name: nameOf(tx),
            accountId: tx.accountId,
            kind: taxed ? 'income' : 'exempt',
            proceeds: round2(amount),
            cost: 0,
            fees: 0,
            result: taxed ? round2(amount) : 0,
            ...(withholding > 0 ? { tax: round2(withholding) } : {}),
            confidence: confidenceOf(missing, meaningsOf(tx)),
            steps: withholding > 0 ? [{ key: 'withholdingTax', params: { amount: round2(withholding) } }] : [],
            missing,
            noteKey: taxed ? noteKey : 'ukNotResident',
            ...(taxed ? { box: INCOME_BOXES[noteKey] } : {}),
        });
    }
    if (complexWrapperRows.length > 0) anomalies.add('ukForeignWrapper', 'warning', { ids: complexWrapperRows });
    const rewards = capital.rewards.map(leftOut);
    incomeLines.push(...rewards);
    totals.misc += rewards.reduce((sum, line) => sum + line.result, 0);

    // ---- Tax of the year ----
    const dividends = totals.ukDividends + totals.ukFundDividends + totals.foreignDividends;
    const savings = totals.ukInterest + totals.foreignInterest;
    // Miscellaneous income is tax-free up to the trading allowance (ITTOIA 2005, Part 6A)
    const tradingAllowance = params.incomeTax.tradingAllowance.value;
    const miscAllowance = Math.min(Math.max(0, totals.misc), tradingAllowance);
    const miscTaxable = round2(Math.max(0, totals.misc) - miscAllowance);
    // A non-resident leaves out British interest and dividends, or claims the allowances: the declaration compares both (ITA 2007, s. 811)
    const income = computeUkIncomeTax({
        otherIncome: earnedKnown ? earnedIncome : 0, miscIncome: miscTaxable, savings: abroad ? 0 : savings, dividends: abroad ? 0 : dividends,
        scottish: !abroad && isScottish(options.nation), withoutAllowances: abroad && !residence?.allowances,
    }, params);

    const chargeable = capitalLines.filter(line => line.capitalKind !== 'property' && line.kind === 'disposal');
    const { cgt, rateChangeAdjustment } = capitalGainsTax(chargeable, {
        params, start: window.start, broughtForward: options.profile.capitalLossesBroughtForward, remainingBasicBand: income.remainingBasicBand,
    });

    // ---- Sections ----
    const sumBy = (lines: readonly TaxLine[], pick: (line: TaxLine) => number): number => round2(lines.reduce((sum, line) => sum + pick(line), 0));
    const countOf = (lines: readonly TaxLine[]): number => lines.reduce((sum, line) => sum + (line.count ?? 1), 0);
    const capitalFigures = (lines: readonly TaxLine[]): TaxFigure[] => [
        { key: 'disposals', amount: countOf(lines) },
        { key: 'proceeds', amount: sumBy(lines, line => line.proceeds) },
        { key: 'allowableCosts', amount: sumBy(lines, line => line.cost + line.fees) },
        { key: 'gains', amount: sumBy(lines, line => Math.max(0, line.result)), tone: 'positive' },
        { key: 'losses', amount: sumBy(lines, line => Math.max(0, -line.result)), tone: 'negative' },
        { key: 'net', amount: sumBy(lines, line => line.result), tone: 'highlight' },
    ];
    const sold = (lines: readonly CapitalLine[]): CapitalLine[] => lines.filter(line => line.kind === 'disposal');
    const securities = capitalLines.filter(line => line.capitalKind === 'listed' || line.capitalKind === 'unlisted');
    const crypto = capitalLines.filter(line => line.capitalKind === 'crypto');
    const chattels = capitalLines.filter(line => line.capitalKind === 'chattel');
    const property = capitalLines.filter(line => line.capitalKind === 'property');
    if (property.length > 0) anomalies.add('ukPropertyDisposal', 'warning', { ids: property.flatMap(line => line.transactionIds) });

    const sections: TaxSection[] = [];
    if (securities.length > 0) sections.push({ id: 'securities', figures: capitalFigures(sold(securities)), lines: securities, legalRef: 'TCGA 1992, ss. 104–106A', notes: [{ key: 'ukShareMatching', params: { days: windowDays } }] });
    if (crypto.length > 0) sections.push({ id: 'crypto', figures: capitalFigures(sold(crypto)), lines: crypto, legalRef: 'HMRC Cryptoassets Manual CRYPTO22200', notes: [{ key: 'ukCryptoPooling' }] });
    if (incomeLines.length > 0) {
        sections.push({
            id: 'income',
            figures: [
                { key: 'ukDividends', amount: round2(totals.ukDividends) },
                { key: 'ukFundDividends', amount: round2(totals.ukFundDividends) },
                { key: 'foreignDividends', amount: round2(totals.foreignDividends) },
                { key: 'ukInterest', amount: round2(totals.ukInterest) },
                { key: 'foreignInterest', amount: round2(totals.foreignInterest) },
                { key: 'miscIncome', amount: round2(totals.misc) },
                { key: 'withholdingTax', amount: round2(totals.withholding) },
            ].filter(figure => figure.amount !== 0),
            lines: incomeLines,
            legalRef: 'ITA 2007, ss. 7–13A; ITTOIA 2005, Part 4',
            notes: [
                { key: 'ukIncomeAllowances', params: { dividend: params.dividends.allowance.value, psa: income.personalSavingsAllowance } },
                ...(totals.misc > 0 ? [{ key: 'ukTradingAllowance', params: { allowance: tradingAllowance } }] : []),
            ],
        });
    }
    if (wrapperLines.length > 0) sections.push({ id: 'wrappers', figures: [{ key: 'exemptAmount', amount: sumBy(wrapperLines.filter(line => line.kind === 'exempt'), line => line.proceeds) }], lines: wrapperLines, notes: [{ key: 'ukWrappers' }] });
    if (chattels.length > 0) {
        sections.push({
            id: 'chattels',
            figures: [...capitalFigures(sold(chattels)), { key: 'exemptDisposals', amount: chattels.filter(line => line.kind === 'exempt').length }],
            lines: chattels,
            legalRef: 'TCGA 1992, ss. 262, 263, 45, 21',
            notes: [{ key: 'ukChattels', params: { threshold: params.chattels.exemption.value, factor: `${params.chattels.marginalReliefFactor.numerator}/${params.chattels.marginalReliefFactor.denominator}` } }],
        });
    }
    if (property.length > 0) sections.push({ id: 'realEstate', figures: capitalFigures(property), lines: property, notes: [{ key: 'ukProperty' }] });

    // ---- Forms ----
    const boxes = new Map(entry.forms.map(box => [`${box.formId}:${box.concept}`, box.boxId]));
    const formBox = (formId: string, concept: string, amount: number, lines: readonly TaxLine[], steps: CalcStep[] = [], kind: FormBox['kind'] = 'amount'): FormBox | null => {
        const boxId = boxes.get(`${formId}:${concept}`);
        if (boxId === undefined) return null;
        return { boxId, labelKey: `tax:report.boxes.${formId}.${concept}`, amount: round2(amount), confidence: worst(lines.map(line => line.confidence)), steps, kind };
    };
    const sa108Section = (prefix: string, lines: readonly TaxLine[]): Array<FormBox | null> => lines.length === 0 ? [] : [
        formBox('SA108', `${prefix}_disposals`, countOf(lines), lines, [], 'count'),
        formBox('SA108', `${prefix}_proceeds`, sumBy(lines, line => line.proceeds), lines),
        formBox('SA108', `${prefix}_costs`, sumBy(lines, line => line.cost + line.fees), lines),
        formBox('SA108', `${prefix}_gains`, sumBy(lines, line => Math.max(0, line.result)), lines),
        formBox('SA108', `${prefix}_losses`, sumBy(lines, line => Math.max(0, -line.result)), lines),
    ];
    const anyEstimate = chargeable.some(line => line.confidence !== 'determined');
    const sa108Boxes = [
        ...sa108Section('crypto', sold(crypto)),
        ...sa108Section('other', sold(chattels)),
        ...sa108Section('listed', sold(securities).filter(line => line.capitalKind === 'listed')),
        ...sa108Section('unlisted', sold(securities).filter(line => line.capitalKind === 'unlisted')),
        cgt.broughtForwardUsed > 0 ? formBox('SA108', 'losses_brought_forward_used', cgt.broughtForwardUsed, chargeable) : null,
        cgt.carriedForward > 0 ? formBox('SA108', 'losses_carried_forward', cgt.carriedForward, chargeable) : null,
        rateChangeAdjustment > 0 ? formBox('SA108', 'cgt_rate_change_adjustment', rateChangeAdjustment, chargeable, [{ key: 'ukCgtRateChange', params: { adjustment: rateChangeAdjustment } }]) : null,
        anyEstimate ? formBox('SA108', 'estimates_or_valuations', 0, chargeable, [], 'text') : null,
    ].filter((box): box is FormBox => box !== null)
        .map(box => (box.kind === 'text' ? { ...box, text: 'X' } : box));

    const foreign = { interest: totals.foreignInterest, dividends: totals.foreignDividends };
    const apart = needsForeignPages(foreign, params);
    const miscStep: CalcStep = { key: 'ukTradingAllowance', params: { income: round2(totals.misc), allowance: round2(miscAllowance), taxable: miscTaxable } };
    const dividendLines = (origin: string): TaxLine[] => incomeLines.filter(line => line.noteKey === origin);
    const sa100Boxes = [
        totals.ukInterest !== 0 ? formBox('SA100', 'uk_interest_untaxed', totals.ukInterest, dividendLines('ukInterest')) : null,
        totals.foreignInterest !== 0 && !apart ? formBox('SA100', 'foreign_interest_small', totals.foreignInterest, dividendLines('ukForeignInterest')) : null,
        totals.ukDividends !== 0 ? formBox('SA100', 'uk_dividends', totals.ukDividends, dividendLines('ukDividend')) : null,
        totals.ukFundDividends !== 0 ? formBox('SA100', 'other_dividends', totals.ukFundDividends, dividendLines('ukFundDividend')) : null,
        totals.foreignDividends !== 0 && !apart ? formBox('SA100', 'foreign_dividends_small', totals.foreignDividends, dividendLines('ukForeignDividend')) : null,
        miscTaxable > 0 ? formBox('SA100', 'other_taxable_income', miscTaxable, rewards, [miscStep]) : null,
    ].filter((box): box is FormBox => box !== null);
    const forms: FormSheet[] = [];
    if (sa100Boxes.length > 0) forms.push({ formId: 'SA100', officialUrl: formUrl('SA100'), boxes: sa100Boxes });
    if (sa108Boxes.length > 0) forms.push({ formId: 'SA108', officialUrl: formUrl('SA108'), boxes: sa108Boxes });
    if (apart) {
        const certainty = (origin: string): FiscalConfidence => worst(dividendLines(origin).map(line => line.confidence));
        forms.push(foreignPages(foreign, totals.withholding, params, { interest: certainty('ukForeignInterest'), dividends: certainty('ukForeignDividend') }));
    }

    // ---- Summary ----
    const estimatedTax = round2(cgt.tax + income.savingsTax + income.dividendTax + income.miscTax);
    const summaryFigures: TaxFigure[] = [
        ...(options.earnedIncome && earnedKnown ? [{ key: 'earnedTaxable', amount: round2(earnedIncome) } as TaxFigure] : []),
        { key: 'ukTaxableIncome', amount: income.taxableIncome, params: { band: income.band } },
        { key: 'ukPersonalAllowance', amount: income.personalAllowance },
        ...(savings !== 0 ? [{ key: 'ukSavingsTax', amount: income.savingsTax } as TaxFigure] : []),
        ...(dividends !== 0 ? [{ key: 'ukDividendTax', amount: income.dividendTax } as TaxFigure] : []),
        ...(totals.misc !== 0 ? [{ key: 'ukMiscIncomeTax', amount: income.miscTax } as TaxFigure] : []),
        { key: 'ukNetGains', amount: cgt.netGains },
        { key: 'ukAnnualExemptUsed', amount: cgt.annualExemptUsed },
        ...(cgt.broughtForwardUsed > 0 ? [{ key: 'ukLossesBroughtForwardUsed', amount: cgt.broughtForwardUsed } as TaxFigure] : []),
        { key: 'ukTaxableGains', amount: cgt.taxableGains },
        { key: 'ukCgt', amount: cgt.tax, tone: 'highlight' },
        ...(rateChangeAdjustment > 0 ? [{ key: 'ukCgtRateChangeAdjustment', amount: rateChangeAdjustment } as TaxFigure] : []),
        { key: 'estimatedTax', amount: estimatedTax, tone: 'highlight' },
    ];

    return {
        jurisdiction: 'UK',
        taxYear: options.taxYear,
        currency: 'GBP',
        period: { start: window.start, end: window.end },
        engineVersion: TAX_ENGINE_VERSION,
        registry,
        sections,
        forms,
        headline: {
            gains: sumBy(chargeable, line => Math.max(0, line.result)),
            losses: sumBy(chargeable, line => Math.max(0, -line.result)),
            net: sumBy(chargeable, line => line.result),
            taxableIncome: round2(dividends + savings + totals.misc),
            estimatedTax,
        },
        summary: { figures: summaryFigures, steps: [...(totals.misc > 0 ? [miscStep] : []), ...income.steps, ...cgt.steps] },
        anomalies: anomalies.list(),
        dataQuality: measureQuality(sections),
        carryforwards: cgt.carriedForward > 0 ? [{ fromYear: options.taxYear, amount: cgt.carriedForward }] : [],
        ...(capital.missingPrices.length > 0 ? { missingPrices: capital.missingPrices } : {}),
    };
}
