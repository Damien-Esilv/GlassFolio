/**
 * French tax report (Epic E55 — TGLA-355): the income year of a French tax resident, in euros.
 *
 * - Securities in brokerage accounts: one weighted average price per security across every account (art. 150-0 D),
 *   losses of the last ten years carried forward, the oldest first.
 * - Digital assets: art. 150 VH bis, the global portfolio valued at the market price of each cession day when it is
 *   known; exchanges between cryptoassets are neutral; exempt below the year's threshold.
 * - Dividends, interest and coupons; staking rewards listed apart (no settled doctrine).
 * - PEA withdrawals: the share of gain in each withdrawal.
 * - Precious metals, collectibles and vehicles: taxe forfaitaire or gains regime, whichever is lower (art. 150 UA,
 *   150 VI to 150 VM), never in the securities result.
 * - Property sales: the notary computes and pays the tax; listed for information.
 * - Accounts abroad: one 3916 / 3916-bis for each account, and the box of the 2042 to tick.
 * Every rate comes from the registry, through the year's rules.
 */
import type { FiscalConfidence, FiscalProfile, FrTaxProfile, TaxableEvent } from '../../../../types/types.backend';
import { buildTaxSummary, comparePFUvsBareme, securitiesNetByYear } from '../../../fiscal/taxEngine';
import { getFiscalRulesOrThrow } from '../../../fiscal/taxRules';
import { hasAcquisitionProof, preciousGoodsCategoryOf, simulatePreciousPosition, type PreciousGoodsCategory } from '../../../fiscal/preciousGoodsTax';
import { buildRealizedEvents } from '../../../portfolio/positionLedger';
import { taxYearWindow } from '../../core/taxYear';
import { AnomalyLog, COIN_DOUBTS, type DoubtMeanings } from '../../engine/anomalies';
import { rewardLines } from '../../engine/cryptoRewards';
import { coinSymbol } from '../../engine/cryptoRows';
import {
    TAX_ENGINE_VERSION,
    measureQuality,
    round2,
    roundQuantity,
    sortMissingPrices,
    type CalcStep,
    type FormBox,
    type FormSheet,
    type TaxFigure,
    type TaxLine,
    type TaxReport,
    type TaxSection,
} from '../../engine/report';
import { convertToCurrency, dayOf, enrich, fxMissing, taxClassOf, unclassifiedDisposals, type EnrichedTransaction, type TaxComputationInput } from '../../engine/transactions';
import { getRegistryInfo, resolveRegistryEntry } from '../../registry/loadRegistry';
import { summarizeEarnedIncome, type EarnedIncomeYear } from '../../engine/earnedIncome';
import { isPartnerId, SELF_ID, type ReturnPeriod } from '../../household/household';
import { frCryptoRewards } from './cryptoGains';
import { frEarnedIncome, type FrEarnedIncome } from './earnedIncome';
import { foreignAccountReturns, isCountryKnown } from './foreignAccounts';
import { FR_FORM_URLS } from './formLinks';

export interface FrComputeOptions {
    taxYear: string;
    profile: FrTaxProfile;
    subdivisionId?: string | null;
    /**
     * Salaries, benefits and pensions of the year (TGLA-374). Absent: the profile's single figure is taken as known
     * (older callers and tests). Present but unknown: nothing is assumed, the report says the income is missing.
     */
    earnedIncome?: EarnedIncomeYear;
    /** Taxable profit of the businesses, when there are some: a loss is negative (TGLA-413) */
    businessProfit?: number;
    /** Birth dates by person, when known: a student's exemption depends on them (TGLA-379) */
    birthDates?: Readonly<Record<string, string>>;
    /** The person of the first column: the user, or their partner when they file apart (TGLA-388) */
    main?: string;
    /** The part of the year this return covers, when a death splits it */
    period?: ReturnPeriod;
}

/** What the doubts of an event mean for the user. */
const DOUBT_MEANINGS: DoubtMeanings = {
    acquisition_cost_unknown: { key: 'acquisitionCostUnknown', severity: 'blocking' },
    quantity_exceeds_holdings: { key: 'disposalExceedsHoldings', severity: 'blocking' },
    fx_rate_missing: { key: 'fxRateMissing', severity: 'blocking' },
    fx_rate_estimated: { key: 'fxRateEstimated', severity: 'info' },
    pea_valuation_approximated: { key: 'peaValuationApproximated', severity: 'info' },
    pea_open_date_missing: { key: 'peaOpenDateMissing', severity: 'warning' },
};

const CRYPTO_MEANINGS: DoubtMeanings = {
    ...DOUBT_MEANINGS,
    ...COIN_DOUBTS,
    exchange_exceeds_holdings: { key: 'exchangeExceedsHoldings', severity: 'warning' },
    // The rows are the sales: the assets concerned are those of the missing prices
    portfolio_valuation_approximated: { key: 'cryptoPortfolioApproximated', severity: 'warning', unnamed: true },
    portfolio_valuation_incomplete: { key: 'cryptoPortfolioIncomplete', severity: 'blocking', unnamed: true },
    crypto_withdrawal_unmatched: { key: 'withdrawalUnmatched', severity: 'info' },
};

function eventKind(event: TaxableEvent): TaxLine['kind'] {
    if (event.eventType === 'pea_withdrawal') return 'withdrawal';
    if (['dividend', 'interest', 'coupon', 'staking_reward', 'other_income'].includes(event.eventType)) return 'income';
    return 'disposal';
}

/** Box of the return each kind of event adds up in (`securities_net` is 3VG or 3VH, by its sign). */
const EVENT_BOXES: Readonly<Partial<Record<TaxableEvent['eventType'], string>>> = {
    capital_gain: 'securities_net',
    capital_loss: 'securities_net',
    dividend: 'dividends_with_allowance',
    interest: 'other_investment_income',
    coupon: 'other_investment_income',
};

function eventToLine(event: TaxableEvent, prefix: string): TaxLine {
    const steps: CalcStep[] = event.explanationKey
        ? [{ key: `fr.${event.explanationKey}`, params: Object.fromEntries(Object.entries(event.explanationParams ?? {}).map(([key, value]) => [key, key === 'quantity' ? roundQuantity(value) : round2(value)])) }]
        : [];
    const tax = (event.incomeTax ?? 0) + (event.socialContributions ?? 0);
    // A withdrawal from a PEA is declared only when it is taxed, in its first five years
    const box = event.eventType === 'pea_withdrawal' ? ((event.incomeTax ?? 0) > 0 ? 'pea_early_gain' : undefined) : EVENT_BOXES[event.eventType];
    return {
        id: `${prefix}-${event.transactionIds.join('-')}`,
        transactionIds: event.transactionIds,
        date: dayOf(event.eventDate),
        symbol: event.symbol,
        name: event.instrumentName,
        accountId: event.accountId,
        kind: eventKind(event),
        proceeds: round2(event.grossAmount),
        cost: round2(event.acquisitionCost),
        fees: round2(event.fees),
        result: round2(event.taxableAmount),
        ...(tax > 0 ? { tax: round2(tax) } : event.withholdingTax ? { tax: round2(Math.abs(event.withholdingTax)) } : {}),
        confidence: event.confidence,
        steps,
        missing: event.missingData ?? [],
        ...(event.legalReference ? { legalRef: event.legalReference } : {}),
        ...(box ? { box } : {}),
        ...(event.eventType === 'staking_reward' ? { noteKey: 'frStaking', confidence: 'complex' as const } : {}),
    };
}

export function computeFrReport(input: TaxComputationInput, options: FrComputeOptions): TaxReport {
    const { taxYear, profile } = options;
    const resolved = resolveRegistryEntry('FR', taxYear);
    const window = taxYearWindow('FR', taxYear);
    const registry = getRegistryInfo('FR', taxYear);
    if (!resolved || !window || !registry) throw new Error(`No French tax rules for ${taxYear}`);
    const entry = resolved.entry;
    const rules = getFiscalRulesOrThrow(taxYear, 'FR');
    // Earned income: what the barème taxes besides investments, from the year's lines (or the profile's old figure)
    const youth = { youth: entry.params.youth, taxYear, birthDates: options.birthDates ?? {} };
    const earned = options.earnedIncome
        ? (options.earnedIncome.known ? frEarnedIncome(options.earnedIncome, entry.params.earnedIncome, youth) : null)
        : { ...frEarnedIncome(summarizeEarnedIncome([{ kind: 'other', amount: profile.otherTaxableIncome, source: 'manual' }]), entry.params.earnedIncome, youth), steps: [] };
    const { businessProfit } = options;
    const earnedTaxable = earned || businessProfit !== undefined ? Math.max(0, (earned?.taxable ?? 0) + (businessProfit ?? 0)) : undefined;
    const earnedConfidence: FiscalConfidence = options.earnedIncome?.estimated ? 'estimated' : 'determined';
    const period = { start: options.period?.start ?? window.start, end: options.period?.end ?? window.end };
    const inYear = (date: string): boolean => dayOf(date) >= period.start && dayOf(date) <= period.end;

    // Losses carried into the year: the latest notice's, then the journal's own years after it
    const maxYears = rules.lossCarryforward.maxYears;
    const chainYears = lossChainYears(input, profile, taxYear, maxYears);
    const carried = carriedLossesAtStart(
        profile.lossCarryforwards,
        profile.lossCarryforwardsAsOf,
        chainYears.length > 0 ? securitiesNetByYear([...input.transactions], [...input.accounts], [...input.institutes], [...input.instruments], chainYears, input.rateLookup) : {},
        taxYear,
        maxYears,
    );
    const legacyProfile: FiscalProfile = {
        fiscalShares: profile.fiscalShares,
        otherTaxableIncome: earnedTaxable ?? 0,
        hasOpted2OP: profile.hasOpted2OP,
        familyStatus: profile.familyStatus,
        lossCarryforwards: carried,
    };
    const summary = buildTaxSummary(
        [...input.transactions], [...input.accounts], [...input.institutes], [...input.instruments],
        taxYear, legacyProfile, 'FR', { rateToEur: input.rateLookup, cryptoPriceAt: input.cryptoPriceAt, ...(options.period ? { within: inYear } : {}) },
    );

    // The whole journal with its accounts and assets, amounts in euros
    const rows = convertToCurrency(enrich(input), 'EUR', input.rateLookup);

    const anomalies = new AnomalyLog();
    if (resolved.carriedOver) anomalies.add('ratesCarriedOver', 'info', { params: { year: entry.taxYear } });
    if (earnedTaxable === undefined) anomalies.add('earnedIncomeMissing', 'warning', { params: { year: taxYear } });
    else if (options.earnedIncome?.estimated) anomalies.add('earnedIncomeEstimated', 'info');
    for (const key of new Set(earned?.issues.map(issue => issue.key))) anomalies.add(key, key === 'studentTooOld' ? 'warning' : 'info', { params: { year: taxYear, age: entry.params.youth.studentMaximumAge.value } });
    for (const event of [...summary.cto.events, ...summary.income.events, ...summary.pea.withdrawals]) {
        anomalies.addDoubts(event.missingData ?? [], DOUBT_MEANINGS, { ids: event.transactionIds, symbols: [event.symbol] });
    }
    // A crypto gain depends on the whole portfolio: the rows to look at are those behind each doubt, not the sales
    const rowSymbol = new Map(rows.map(tx => [tx.id, coinSymbol(tx)]));
    for (const [doubt, ids] of Object.entries(summary.crypto.causes)) {
        anomalies.addDoubts([doubt], CRYPTO_MEANINGS, { ids, symbols: ids.map(id => rowSymbol.get(id) ?? '') });
    }

    const sections: TaxSection[] = [];
    const sumBy = (lines: readonly TaxLine[], pick: (line: TaxLine) => number): number => round2(lines.reduce((sum, line) => sum + pick(line), 0));

    // ---- Securities ----
    const securities = summary.cto.events.map(event => eventToLine(event, 'cto'));
    const carry = lossCarryforwardDetail(carried, taxYear, maxYears, summary.cto.netResult);
    if (securities.length > 0 || carry.available > 0) {
        sections.push({
            id: 'securities',
            figures: [
                { key: 'disposals', amount: securities.length },
                { key: 'proceeds', amount: sumBy(securities, line => line.proceeds) },
                { key: 'gains', amount: round2(summary.cto.totalGains), tone: 'positive' },
                { key: 'losses', amount: round2(summary.cto.totalLosses), tone: 'negative' },
                { key: 'net', amount: round2(summary.cto.netResult), tone: 'highlight' },
                ...(carry.available > 0 ? [
                    { key: 'lossesBroughtForward', amount: round2(carry.available) },
                    { key: 'lossesUsed', amount: round2(summary.cto.lossesApplied) },
                ] as TaxFigure[] : []),
            ],
            lines: securities,
            legalRef: 'CGI, art. 150-0 A ; 150-0 D',
            notes: [{ key: 'frPmpAllAccounts' }, { key: 'frLossCarryforward', params: { years: rules.lossCarryforward.maxYears } }],
        });
    }

    // ---- Digital assets ----
    const crypto = summary.crypto.events.map(event => eventToLine(event, 'crypto'));
    if (crypto.length > 0) {
        sections.push({
            id: 'crypto',
            figures: [
                { key: 'disposals', amount: crypto.length },
                { key: 'cessionsTotal', amount: round2(summary.crypto.totalCessions) },
                { key: 'gains', amount: round2(summary.crypto.totalGains), tone: 'positive' },
                { key: 'losses', amount: round2(summary.crypto.totalLosses), tone: 'negative' },
                { key: 'net', amount: round2(summary.crypto.netResult), tone: 'highlight' },
            ],
            lines: crypto,
            legalRef: 'CGI, art. 150 VH bis',
            notes: [
                summary.crypto.exceedsThreshold
                    ? { key: 'frCryptoTaxable', params: { threshold: summary.crypto.thresholdAmount } }
                    : { key: 'frCryptoExempt', params: { threshold: summary.crypto.thresholdAmount } },
                { key: 'frCryptoSwapNeutral' },
                { key: 'frCryptoNoCarryforward' },
            ],
        });
    }

    // ---- Income ----
    const received = summary.income.events.map(event => eventToLine(event, 'income'));
    // Coins received are taxed when sold, at no cost: listed for information
    const rewards = rewardLines(frCryptoRewards(rows, taxYear, input.cryptoPriceAt).filter(({ tx }) => inYear(tx.transactionDate)), tx => (tx.subType === 'MINING_REWARD' ? 'frMining' : 'frStaking'), () => 'complex');
    const income = [...received, ...rewards];
    if (income.length > 0) {
        sections.push({
            id: 'income',
            figures: [
                { key: 'dividends', amount: round2(summary.income.totalDividends) },
                { key: 'interest', amount: round2(summary.income.totalInterest) },
                { key: 'coupons', amount: round2(summary.income.totalCoupons) },
                { key: 'withholdingTax', amount: round2(summary.income.withholdingTaxPaid) },
                { key: 'frCryptoRewards', amount: sumBy(rewards, line => line.result) },
            ].filter(figure => figure.amount !== 0),
            lines: income,
            ...(received.length > 0 ? { legalRef: 'CGI, art. 158 ; 200 A' } : {}),
            notes: received.length > 0 ? [{ key: 'frIncomePfu' }] : [],
        });
    }

    // ---- PEA ----
    const pea = summary.pea.withdrawals.map(event => eventToLine(event, 'pea'));
    if (pea.length > 0) {
        sections.push({
            id: 'wrappers',
            figures: [
                { key: 'peaTaxableGain', amount: round2(summary.pea.taxableGain) },
                { key: 'peaIncomeTax', amount: round2(summary.pea.incomeTax) },
                { key: 'peaSocialContributions', amount: round2(summary.pea.socialContributions) },
            ],
            lines: pea,
            legalRef: 'CGI, art. 150-0 A II-2 ; 157, 5° bis',
            notes: [{ key: 'frPeaCollectedByBank' }],
        });
    }

    // ---- Precious metals, collectibles, vehicles ----
    const movables = computeMovables(rows, taxYear, inYear);
    if (movables.undetailed.length > 0) anomalies.add('movableDetailsMissing', 'warning', { ids: movables.undetailed });
    if (movables.lines.length > 0) {
        sections.push({
            id: 'movables',
            figures: [
                { key: 'disposals', amount: movables.lines.length },
                { key: 'proceeds', amount: sumBy(movables.lines, line => line.proceeds) },
                { key: 'movablesTax', amount: round2(movables.tax), tone: 'highlight' },
            ],
            lines: movables.lines,
            legalRef: 'CGI, art. 150 UA, 150 VI–150 VM',
            notes: [{ key: 'frMovablesBest' }, { key: 'frMovablesPaidAtSale' }],
        });
    }

    // ---- Property ----
    const property = computePropertySales(rows, inYear);
    if (property.length > 0) {
        sections.push({ id: 'realEstate', figures: [{ key: 'disposals', amount: property.length }, { key: 'proceeds', amount: sumBy(property, line => line.proceeds) }], lines: property, legalRef: 'CGI, art. 150 U–150 VH', notes: [{ key: 'frPropertyNotary' }] });
    }

    // ---- Forms ----
    const forms = buildFrForms(summary.formMappings, crypto, movables.lines, entry.forms, summary.crypto.events);
    if (earned && options.earnedIncome) addEarnedIncomeBoxes(forms, earned, options.main, entry.forms, earnedConfidence);
    const abroad = foreignAccountReturns(input, taxYear);
    if (abroad.sheet) {
        const boxes = entry.forms.filter(box => box.formId === '2042' && abroad.ticks.some(concept => concept === box.concept));
        incomeReturnSheet(forms).boxes.push(...boxes.map(({ boxId }): FormBox => ({
            boxId, labelKey: `tax:report.boxes.2042.${boxId}`, amount: 0, kind: 'text', textKey: 'tax:report.foreign.tick', confidence: 'determined', steps: [],
        })));
        forms.push(abroad.sheet);
        if (abroad.incomplete.length > 0) anomalies.add('foreignAccountIncomplete', 'info', { params: { names: abroad.incomplete.join(', ') } });
    }
    const unclassified = unclassifiedDisposals(rows, inYear);
    if (unclassified.length > 0) anomalies.add('taxClassUnknown', 'warning', { ids: unclassified });
    const withoutCountry = institutionsWithoutCountry(input);
    if (withoutCountry.length > 0) anomalies.add('institutionCountryMissing', 'warning', { params: { count: withoutCountry.length, names: withoutCountry.join(', ') } });

    // ---- Tax of the year ----
    const comparison = comparePFUvsBareme([...summary.cto.events, ...summary.income.events], legacyProfile, rules, carry.available);
    const securitiesAndIncomeTax = profile.hasOpted2OP ? comparison.baremeTotal : comparison.pfuTotal;
    const cryptoTax = summary.crypto.exceedsThreshold ? Math.max(0, summary.crypto.netResult) * (rules.pfu.irRate + rules.socialContributions.totalRate) : 0;
    const peaTax = summary.pea.incomeTax + summary.pea.socialContributions;
    const estimatedTax = round2(securitiesAndIncomeTax + cryptoTax + peaTax + movables.tax);
    // Without the year's earned income the barème cannot be compared: the PFU stays, nothing is recommended
    const summaryFigures: TaxFigure[] = [
        ...(earnedTaxable !== undefined && options.earnedIncome ? [{ key: 'earnedTaxable', amount: earnedTaxable } as TaxFigure] : []),
        { key: 'frPfuTotal', amount: round2(comparison.pfuTotal), tone: profile.hasOpted2OP ? 'neutral' : 'highlight' },
        ...(earned || profile.hasOpted2OP ? [{ key: 'frBaremeTotal', amount: round2(comparison.baremeTotal), tone: profile.hasOpted2OP ? 'highlight' : 'neutral' } as TaxFigure] : []),
        ...(cryptoTax > 0 ? [{ key: 'frCryptoTax', amount: round2(cryptoTax) } as TaxFigure] : []),
        ...(peaTax > 0 ? [{ key: 'frPeaTax', amount: round2(peaTax) } as TaxFigure] : []),
        ...(movables.tax > 0 ? [{ key: 'movablesTax', amount: round2(movables.tax) } as TaxFigure] : []),
        { key: 'estimatedTax', amount: estimatedTax, tone: 'highlight' },
    ];
    const summarySteps: CalcStep[] = [
        ...(earned ? earned.steps : []),
        earned
            ? { key: 'frRecommendation', params: { recommendation: comparison.recommendation, option: profile.hasOpted2OP ? 'BAREME' : 'PFU' } }
            : { key: 'frRecommendationUnavailable' },
    ];

    const capital = [...securities, ...crypto];
    return {
        jurisdiction: 'FR',
        taxYear,
        currency: 'EUR',
        period,
        engineVersion: TAX_ENGINE_VERSION,
        registry,
        sections,
        forms,
        headline: {
            gains: sumBy(capital, line => Math.max(0, line.result)),
            losses: sumBy(capital, line => Math.max(0, -line.result)),
            net: sumBy(capital, line => line.result),
            taxableIncome: round2(summary.income.totalDividends + summary.income.totalInterest + summary.income.totalCoupons),
            estimatedTax,
        },
        summary: { figures: summaryFigures, steps: summarySteps },
        anomalies: anomalies.list(),
        dataQuality: measureQuality(sections),
        carryforwards: carry.remaining,
        ...(summary.crypto.missingPrices.length > 0 ? { missingPrices: sortMissingPrices(summary.crypto.missingPrices) } : {}),
    };
}

/**
 * Losses of earlier years, oldest first: what can still be used this year, and what is left after it, each with the
 * last year it can be used in (art. 150-0 D, 11).
 */
/** The earlier years whose sales the chain of carried losses reads from the journal. */
function lossChainYears(input: TaxComputationInput, profile: FrTaxProfile, taxYear: string, maxYears: number): string[] {
    const year = Number(taxYear);
    const asOf = noticeYear(profile.lossCarryforwards, profile.lossCarryforwardsAsOf, year);
    let first = Number.POSITIVE_INFINITY;
    for (const tx of input.transactions) {
        const txYear = Number(tx.transactionDate.slice(0, 4));
        if (tx.type === 'SELL' && txYear < first) first = txYear;
    }
    // A gain uses the oldest losses first: two spans back is enough to know what is left of the usable ones
    const start = Math.max(asOf + 1, first, year - 2 * maxYears);
    const years: string[] = [];
    for (let y = start; y < year; y++) years.push(String(y));
    return years;
}

/** Income year the entered losses are valid at: the one given, or the year before when none is (as entered so far). */
function noticeYear(stored: Record<string, number> | undefined, asOf: string | undefined, year: number): number {
    if (asOf && /^\d{4}$/.test(asOf)) return Number(asOf);
    return stored && Object.values(stored).some(amount => amount > 0) ? year - 1 : Number.NEGATIVE_INFINITY;
}

/**
 * Securities losses still to carry at the start of the year, by the year they arose (CGI, art. 150-0 D, 11): those
 * the latest tax notice lists (entered by the user, valid after the declaration of `asOf`), then, year after year up
 * to the one computed, the net losses the journal shows and the net gains that use them up, oldest first. Without any
 * entry the whole chain comes from the journal. A loss older than `maxYears` is gone.
 */
export function carriedLossesAtStart(
    stored: Record<string, number> | undefined,
    asOf: string | undefined,
    netByYear: Readonly<Record<string, number>>,
    taxYear: string,
    maxYears: number,
): Record<string, number> {
    const year = Number(taxYear);
    const noticeAt = noticeYear(stored, asOf, year);
    const pool = new Map<number, number>();
    for (const [from, amount] of Object.entries(stored ?? {})) {
        const origin = Number(from);
        if (Number.isFinite(origin) && origin <= noticeAt && amount > 0) pool.set(origin, amount);
    }
    const years = Object.keys(netByYear).map(Number).filter(y => y > noticeAt && y < year).sort((a, b) => a - b);
    for (const y of years) {
        const net = netByYear[String(y)] ?? 0;
        if (net < 0) {
            pool.set(y, (pool.get(y) ?? 0) - net);
            continue;
        }
        let toUse = net;
        for (const origin of [...pool.keys()].sort((a, b) => a - b)) {
            if (toUse <= 0) break;
            if (origin < y - maxYears) continue;
            const amount = pool.get(origin) ?? 0;
            const used = Math.min(amount, toUse);
            pool.set(origin, amount - used);
            toUse -= used;
        }
    }
    return Object.fromEntries(
        [...pool].filter(([origin, amount]) => origin >= year - maxYears && origin < year && round2(amount) > 0).map(([origin, amount]) => [String(origin), round2(amount)]),
    );
}

export function lossCarryforwardDetail(
    stored: Record<string, number> | undefined,
    taxYear: string,
    maxYears: number,
    yearNet: number,
): { available: number; remaining: TaxReport['carryforwards'] } {
    const year = Number(taxYear);
    const usable = Object.entries(stored ?? {})
        .map(([from, amount]) => ({ from: Number(from), amount }))
        .filter(item => Number.isFinite(item.from) && item.from < year && item.from >= year - maxYears && item.amount > 0)
        .sort((a, b) => a.from - b.from);
    const available = usable.reduce((sum, item) => sum + item.amount, 0);
    let toUse = Math.max(0, yearNet);
    const remaining: TaxReport['carryforwards'] = [];
    for (const item of usable) {
        const used = Math.min(item.amount, toUse);
        toUse -= used;
        const left = item.amount - used;
        // A loss that reaches its last year unused is lost
        if (left > 0 && item.from + maxYears > year) remaining.push({ fromYear: String(item.from), amount: round2(left), expiresAfter: String(item.from + maxYears) });
    }
    if (yearNet < 0) remaining.push({ fromYear: taxYear, amount: round2(-yearNet), expiresAfter: String(year + maxYears) });
    return { available: round2(available), remaining };
}

/**
 * Banks, brokers and exchanges holding an account but no country: whether a 3916 / 3916-bis is due cannot be known.
 * Self-custody wallets and the holding places of manual assets are not accounts held abroad, so they are left out.
 */
function institutionsWithoutCountry(input: TaxComputationInput): string[] {
    const used = new Set(input.accounts.map(account => account.instituteId));
    return input.institutes
        .filter(institute => used.has(institute.id) && !isCountryKnown(institute, input.accounts))
        .filter(institute => institute.type === 'bank' || institute.type === 'broker' || institute.type === 'exchange')
        .map(institute => institute.name)
        .sort((a, b) => a.localeCompare(b));
}

/**
 * A private car is exempt (CGI, art. 150 UA, II-1°). A collector's car is taxed like a collection item: it is entered
 * as a collectible, not as a vehicle.
 */
const PRIVATE_CAR_LEGAL_REF = 'CGI, art. 150 UA, II-1°';

/** Every sale of a precious metal, an object or a vehicle in the year, under the regime that costs least. */
function computeMovables(rows: readonly EnrichedTransaction[], taxYear: string, inYear: (date: string) => boolean): { lines: TaxLine[]; tax: number; undetailed: string[] } {
    const movables = rows.filter(tx => taxClassOf(tx.instrument) === 'movable' && tx.isFiscal);
    const byInstrument = new Map<string, typeof movables>();
    for (const tx of movables) byInstrument.set(tx.instrumentId, [...(byInstrument.get(tx.instrumentId) ?? []), tx]);
    const lines: TaxLine[] = [];
    const undetailed: string[] = [];
    let tax = 0;
    for (const txs of byInstrument.values()) {
        const instrument = txs[0].instrument;
        if (instrument?.type === 'vehicle') {
            for (const sale of buildRealizedEvents(txs, { keyOf: () => 'movable', methodFor: () => 'WAC' })) {
                const tx = txs.find(row => row.id === sale.txId);
                if (!tx || tx.type !== 'SELL' || !inYear(sale.date)) continue;
                lines.push({
                    id: `movable-${tx.id}`,
                    transactionIds: [tx.id],
                    date: dayOf(sale.date),
                    symbol: tx.assetSymbol || instrument.marketIdentifier.symbol || '',
                    name: instrument.name || tx.label || '',
                    accountId: tx.accountId,
                    kind: 'exempt',
                    proceeds: round2(sale.proceeds),
                    cost: round2(sale.costRemoved),
                    fees: 0,
                    result: round2(sale.proceeds - sale.costRemoved),
                    tax: 0,
                    quantity: sale.quantity,
                    confidence: 'determined',
                    steps: [{ key: 'frPrivateCarExempt' }],
                    missing: [],
                    legalRef: PRIVATE_CAR_LEGAL_REF,
                    noteKey: 'frMovable_privateCar',
                });
            }
            continue;
        }
        const category: PreciousGoodsCategory | null = preciousGoodsCategoryOf(instrument?.details);
        if (!category) {
            // Sold without saying what it is (metal, jewellery, art…): the regime cannot be chosen, the user is told
            undetailed.push(...txs.filter(tx => tx.type === 'SELL' && inYear(tx.transactionDate)).map(tx => tx.id));
            continue;
        }
        const byId = new Map(txs.map(tx => [tx.id, tx]));
        const firstPurchase = txs.filter(tx => tx.type === 'BUY' || tx.type === 'DEPOSIT').map(tx => dayOf(tx.transactionDate)).sort()[0];
        for (const sale of buildRealizedEvents(txs, { keyOf: () => 'movable', methodFor: () => 'WAC' })) {
            const tx = byId.get(sale.txId);
            if (!tx || tx.type !== 'SELL' || !inYear(sale.date)) continue;
            const proceeds = sale.proceeds;
            const known = sale.costRemoved > 0 && Boolean(firstPurchase);
            const simulation = simulatePreciousPosition({
                category,
                quantity: sale.quantity,
                value: proceeds,
                ...(known ? { costBasis: sale.costRemoved, acquisitionDate: firstPurchase } : {}),
                saleDate: dayOf(sale.date),
                hasProof: hasAcquisitionProof(instrument?.details),
                fiscalYear: taxYear,
            });
            tax += simulation.tax;
            const steps: CalcStep[] = [];
            if (simulation.flat) steps.push({ key: 'frMovableFlat', params: { rate: simulation.flat.rate + simulation.flat.crdsRate, tax: simulation.flat.tax } });
            if (simulation.gains.available) steps.push({ key: 'frMovableGains', params: { gain: simulation.gains.gain, years: simulation.gains.yearsHeld, abatement: simulation.gains.abatementRate, tax: simulation.gains.tax } });
            else steps.push({ key: `frMovableGainsUnavailable_${simulation.gains.reason ?? 'no_acquisition'}` });
            const missing = [...fxMissing(tx), ...(known ? [] : ['acquisition_cost_unknown'])];
            lines.push({
                id: `movable-${tx.id}`,
                transactionIds: [tx.id],
                date: dayOf(sale.date),
                symbol: tx.assetSymbol || instrument?.marketIdentifier.symbol || '',
                name: instrument?.name || tx.label || '',
                accountId: tx.accountId,
                kind: simulation.best === 'exempt' ? 'exempt' : 'disposal',
                proceeds: round2(proceeds),
                cost: round2(sale.costRemoved),
                fees: 0,
                result: round2(proceeds - sale.costRemoved),
                tax: round2(simulation.tax),
                quantity: sale.quantity,
                confidence: tx.fxStatus === 'missing' ? 'insufficient_data' : missing.length > 0 ? 'estimated' : 'determined',
                steps,
                missing,
                legalRef: simulation.legalReference,
                noteKey: `frMovable_${simulation.best}`,
            });
        }
    }
    return { lines, tax, undetailed };
}

function computePropertySales(rows: readonly EnrichedTransaction[], inYear: (date: string) => boolean): TaxLine[] {
    return rows
        .filter(tx => tx.type === 'SELL' && taxClassOf(tx.instrument) === 'realEstate' && inYear(tx.transactionDate))
        .map(tx => ({
            id: `property-${tx.id}`,
            transactionIds: [tx.id],
            date: dayOf(tx.transactionDate),
            symbol: tx.assetSymbol || tx.instrument?.marketIdentifier.symbol || '',
            name: tx.instrument?.name || tx.label || '',
            accountId: tx.accountId,
            kind: 'disposal' as const,
            proceeds: round2(Math.abs(parseFloat(tx.amountPrimary || '0'))),
            cost: 0,
            fees: 0,
            result: 0,
            confidence: 'complex' as const,
            steps: [],
            missing: [],
            noteKey: 'frPropertyNotary',
        }));
}

/** The 2042 sheet of the forms to copy, first in the list; added when nothing filled it yet. */
function incomeReturnSheet(forms: FormSheet[]): FormSheet {
    const existing = forms.find(form => form.formId === '2042');
    if (existing) return existing;
    const created: FormSheet = { formId: '2042', officialUrl: FR_FORM_URLS['2042'], boxes: [] };
    forms.unshift(created);
    return created;
}

/** End of a concept's name for each column of the return: the user, the partner, then two dependants. */
export const PERSON_SUFFIXES = ['', '_spouse', '_dependant_1', '_dependant_2'] as const;

/** The column of the return a person's income goes in; a third dependant shares the last one, as the form asks. */
export function personSuffix(memberId: string, people: ReadonlyArray<{ memberId: string }>, main: string = SELF_ID): typeof PERSON_SUFFIXES[number] {
    if (memberId === main) return '';
    if (isPartnerId(memberId)) return '_spouse';
    const rank = people.filter(person => person.memberId !== main && !isPartnerId(person.memberId)).findIndex(person => person.memberId === memberId);
    return rank <= 0 ? '_dependant_1' : '_dependant_2';
}

/** Boxes 1AJ to 1DZ: everyone's earned income as declared, to compare with the pre-filled return. */
function addEarnedIncomeBoxes(forms: FormSheet[], earned: FrEarnedIncome, main: string | undefined, registryBoxes: ReadonlyArray<{ formId: string; boxId: string; concept: string }>, confidence: FiscalConfidence): void {
    const boxOf = new Map(registryBoxes.filter(box => box.formId === '2042').map(box => [box.concept, box.boxId]));
    const values = new Map<string, number>();
    for (const person of earned.people) {
        const suffix = personSuffix(person.memberId, earned.people, main);
        const amounts: Array<[string, number]> = [
            ['salaries', person.salaries], ['unemployment_benefits', person.unemployment], ['actual_expenses', person.actualExpenses ?? 0],
            ['pensions', person.pensions], ['disability_pensions', person.disabilityPensions], ['support_received', person.supportReceived],
        ];
        for (const [concept, amount] of amounts) values.set(`${concept}${suffix}`, round2((values.get(`${concept}${suffix}`) ?? 0) + amount));
    }
    const boxes: FormBox[] = [...values].flatMap(([concept, amount]) => {
        const boxId = boxOf.get(concept);
        return boxId && amount > 0 ? [{ boxId, labelKey: `tax:report.boxes.2042.${boxId}`, amount, confidence, steps: [] }] : [];
    });
    if (boxes.length === 0) return;
    incomeReturnSheet(forms).boxes.unshift(...boxes);
}

/** The forms to copy: 2042 and 2042-C boxes, one 2086 block per cession, and the 2091 / 2092 of each movable sale. */
function buildFrForms(
    mappings: ReturnType<typeof buildTaxSummary>['formMappings'],
    crypto: readonly TaxLine[],
    movables: readonly TaxLine[],
    registryBoxes: ReadonlyArray<{ formId: string; boxId: string; concept: string }>,
    cryptoEvents: readonly TaxableEvent[],
): FormSheet[] {
    const sheets = new Map<string, FormSheet>();
    const sheet = (formId: string): FormSheet => {
        const existing = sheets.get(formId);
        if (existing) return existing;
        const created: FormSheet = { formId, officialUrl: FR_FORM_URLS[formId], boxes: [] };
        sheets.set(formId, created);
        return created;
    };
    for (const mapping of mappings) {
        if (mapping.value === 0) continue;
        sheet(mapping.form).boxes.push({
            boxId: mapping.caseId,
            labelKey: `tax:report.boxes.${mapping.form}.${mapping.caseId}`,
            amount: round2(mapping.value),
            confidence: mapping.confidence,
            steps: mapping.legalReference ? [{ key: 'legalReference', params: { reference: mapping.legalReference } }] : [],
        });
    }

    const box2086 = new Map(registryBoxes.filter(box => box.formId === '2086').map(box => [box.concept, box.boxId]));
    if (crypto.length > 0 && box2086.size > 0) {
        const form = sheet('2086');
        form.rows = crypto.map((line, index) => {
            const params = cryptoEvents[index]?.explanationParams ?? {};
            const totalCost = params.totalCost ?? 0;
            const capitalUsed = params.capitalUsed ?? 0;
            const portfolio = params.portfolioValue ?? 0;
            const net = line.proceeds - line.fees;
            const make = (concept: string, amount: number, kind: FormBox['kind'] = 'amount', text?: string): FormBox | null => {
                const boxId = box2086.get(concept);
                return boxId ? { boxId, labelKey: `tax:report.boxes.2086.${concept}`, amount: round2(amount), confidence: line.confidence, steps: [], kind, ...(text ? { text } : {}) } : null;
            };
            const boxes = [
                make('cession_date', 0, 'text', line.date),
                make('portfolio_value', portfolio),
                make('cession_price', line.proceeds),
                make('cession_fees', line.fees),
                make('cession_net_of_fees', net),
                make('cession_net_of_balancing', line.proceeds),
                make('cession_net', net),
                make('total_acquisition_price', totalCost + capitalUsed),
                make('prior_capital_fractions', capitalUsed),
                make('net_acquisition_price', totalCost),
                make('cession_result', line.result),
            ].filter((box): box is FormBox => box !== null);
            return { key: line.id, boxes };
        });
    }

    for (const line of movables) {
        if (!line.tax) continue;
        const formId = line.noteKey === 'frMovable_flat' ? '2091' : '2092';
        const form = sheet(formId);
        form.rows = [...(form.rows ?? []), {
            key: line.id,
            boxes: [
                { boxId: '', labelKey: `tax:report.boxes.${formId}.object`, amount: 0, kind: 'text', text: line.name, confidence: line.confidence, steps: [] },
                { boxId: '', labelKey: `tax:report.boxes.${formId}.salePrice`, amount: line.proceeds, confidence: line.confidence, steps: [] },
                { boxId: '', labelKey: `tax:report.boxes.${formId}.tax`, amount: line.tax, confidence: line.confidence, steps: line.steps },
            ],
        }];
    }
    return [...sheets.values()];
}
