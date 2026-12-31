/**
 * Tax Engine — Pure Fiscal Calculation Functions
 * 
 * This module contains PURE functions with NO side effects and NO DB access.
 * All data is passed in as parameters: the French tax module (services/tax/jurisdictions/fr)
 * calls these functions on the data that services/tax/taxReportService.ts loads.
 * 
 * Each function returns results with a `confidence` field indicating data quality.
 * 
 * Currently implements French (FR) tax calculations only.
 * The country-scoped rules architecture in taxRules.ts enables future extension.
 */

import {
    UnifiedTransaction,
    Account,
    Institute,
    Instrument,
    TaxableEvent,
    TaxSummaryResult,
    FormCaseMapping,
    FiscalConfidence,
    FiscalProfile,
    WrapperType,
} from '../../types/types.backend';

import {
    getFiscalRulesOrThrow,
    calculateIRPerShare,
    getPEATaxRule,
    planAgeYears,
    FiscalYearRules,
} from './taxRules';

import {
    isTaxableWrapper,
    isPEAWrapper,
    CGI_ARTICLES,
} from '../../constants/fiscalConstants';

import {
    buildRealizedEvents,
    isBalanceStatement,
    quantityDelta,
    resolveFee,
    resolveGrossValue,
    resolveQuantity,
    sortChronologically,
    QTY_EPSILON,
} from '../portfolio/positionLedger';
import { readOwnMoves } from '../portfolio/ownTransfers';
import { explicitQuantity, type CryptoPriceLookup } from '../tax/engine/cryptoRows';
import { isLendingHolding, taxClassOf } from '../tax/engine/transactions';
import { withholdingByIncome } from '../tax/engine/withholding';
import { frCryptoGains } from '../tax/jurisdictions/fr/cryptoGains';
import { eventCurrency, fxFlags } from './eventCurrency';

// ============================================================================
// HELPER TYPES
// ============================================================================

export interface EnrichedTransaction extends UnifiedTransaction {
    account?: Account;
    institute?: Institute;
    instrument?: Instrument;
    resolvedWrapperType?: WrapperType;
    /**
     * Set by `taxInput`: the amounts are in the currency of the tax ('converted' at a known rate, 'estimated' at an
     * approximate one) or still in their own currency because no rate was found ('missing').
     */
    fxStatus?: 'eur' | 'converted' | 'estimated' | 'missing';
}

export interface TaxSummaryOptions {
    /** Market prices in euros on the days the crypto calculation needs them (TGLA-358) */
    cryptoPriceAt?: CryptoPriceLookup;
    /** Only the events of this part of the year: the returns of a year with a death (TGLA-388) */
    within?: (date: string) => boolean;
}

interface CostBasisEntry {
    totalCost: number;
    totalQuantity: number;
}

// ============================================================================
// INTERNAL HELPERS
// ============================================================================

/**
 * Fast fiscal year extractor from transaction date string.
 * Uses O(1) string slicing for ISO 8601 strings (YYYY-MM-DD), with fallback to Date parsing.
 */
function getFiscalYearFromDate(dateStr: string | undefined): string {
    if (!dateStr || dateStr.length < 4) return '';
    if (dateStr.length >= 10 && dateStr.charAt(4) === '-' && dateStr.charAt(7) === '-') {
        return dateStr.substring(0, 4);
    }
    const parsed = new Date(dateStr);
    return isNaN(parsed.getTime()) ? '' : parsed.getFullYear().toString();
}

const symbolOf = (tx: EnrichedTransaction): string =>
    tx.assetSymbol || tx.instrument?.marketIdentifier.symbol || '';

// ============================================================================
// CAPITAL GAINS — CTO (Art. 150-0 A and 150-0 D CGI)
// ============================================================================

/** A sale of securities: the part the holding covered with what it had cost, what the whole sale brought, its fees. */
interface SecuritiesSale {
    tx: EnrichedTransaction;
    quantity: number;
    covered: number;
    cost: number;
    proceeds: number;
    fees: number;
}

/**
 * Every sale of a security held in a taxable account, with its cost at the PMP (Prix Moyen Pondéré).
 * Replays the shared position ledger (same quantity, fee and adjustment rules as the portfolio
 * screens) in weighted-average mode: the PMP is mandatory for securities, whatever cost basis
 * method the account displays.
 *
 * PMP = (Total cost of acquisitions including fees) / Total quantity held
 * Gain = Sale proceeds - (PMP × quantity sold) - sale fees
 *
 * The journal is replayed once, whole, whichever years are asked: a sale owes nothing to what comes after it, except that
 * shares on their way to another account over a New Year are known to be the user's own.
 */
function securitiesSales(rows: readonly EnrichedTransaction[]): SecuritiesSale[] {
    // One weighted average per security across every taxable account of the household (art. 150-0 D, 3):
    // the same share bought in two brokerage accounts has a single PMP. Precious metals, collectibles, vehicles
    // and property follow their own regimes and never enter this calculation.
    const candidates = rows.filter(tx => Boolean(tx.instrumentId)
        && isTaxableWrapper(tx.resolvedWrapperType)
        && taxClassOf(tx.instrument) === 'securities'
        && !Number.isNaN(Date.parse(tx.transactionDate)));
    // Moving shares between two of the user's own accounts is neither a sale nor a purchase
    const { neutral } = readOwnMoves(candidates, tx => tx.instrumentId, resolveQuantity);
    const groups = new Map<string, EnrichedTransaction[]>();
    for (const tx of candidates) {
        if (neutral.has(tx.id)) continue;
        const group = groups.get(tx.instrumentId);
        if (group) group.push(tx);
        else groups.set(tx.instrumentId, [tx]);
    }
    return [...groups.values()].flatMap(group => {
        const byId = new Map(group.map(tx => [tx.id, tx]));
        return buildRealizedEvents(group, { keyOf: () => 'pmp', methodFor: () => 'WAC' }).flatMap(({ txId, quantity: covered, costRemoved }) => {
            const tx = byId.get(txId);
            if (!tx) return [];
            const quantity = resolveQuantity(tx);
            return [{ tx, quantity, covered, cost: costRemoved, proceeds: resolveGrossValue(tx, quantity), fees: resolveFee(tx) }];
        });
    });
}

/**
 * Capital gains of the year on securities. A sale that exceeds the recorded holdings is declared with the missing part at
 * zero cost (conservative), flagged `quantity_exceeds_holdings`.
 */
export function calculateCTOCapitalGains(rows: readonly EnrichedTransaction[], fiscalYear: string): TaxableEvent[] {
    return securitiesSales(rows).filter(({ tx }) => getFiscalYearFromDate(tx.transactionDate) === fiscalYear).map(({ tx, quantity, covered, cost, proceeds, fees }) => {
        const taxableAmount = proceeds - cost - fees;
        const pmp = covered > 0 ? cost / covered : 0;
        const missingData: string[] = [];
        if (cost <= 0) missingData.push('acquisition_cost_unknown');
        if (quantity - covered > QTY_EPSILON) missingData.push('quantity_exceeds_holdings');
        missingData.push(...fxFlags(tx));
        return {
            transactionIds: [tx.id],
            fiscalYear,
            eventType: taxableAmount >= 0 ? 'capital_gain' : 'capital_loss',
            symbol: tx.assetSymbol || tx.instrument?.marketIdentifier.symbol || 'UNKNOWN',
            instrumentName: tx.instrument?.name || tx.label || 'Unknown',
            accountId: tx.accountId,
            wrapperType: tx.resolvedWrapperType,
            grossAmount: proceeds,
            acquisitionCost: cost,
            taxableAmount,
            fees,
            currency: eventCurrency(tx),
            eventDate: tx.transactionDate,
            confidence: missingData.length === 0 ? 'determined' : 'estimated',
            explanation: `PMP: ${pmp.toFixed(4)} × ${covered} = ${cost.toFixed(2)} cost basis. Sale proceeds: ${proceeds.toFixed(2)}. Net: ${taxableAmount.toFixed(2)}`,
            explanationKey: 'cto',
            explanationParams: { pmp, quantity: covered, cost, proceeds, fees, net: taxableAmount },
            legalReference: CGI_ARTICLES.ART_150_0_A,
            missingData: missingData.length > 0 ? missingData : undefined,
        };
    });
}

/**
 * Net result of the taxable securities sales of each year asked (Epic E55): what feeds the chain of carried losses
 * for the years the journal covers. Same cost rules as the year's own report.
 */
export function securitiesNetByYear(rows: readonly EnrichedTransaction[], years: readonly string[]): Record<string, number> {
    const net = Object.fromEntries(years.map(year => [year, 0]));
    for (const { tx, cost, proceeds, fees } of securitiesSales(rows)) {
        const year = getFiscalYearFromDate(tx.transactionDate);
        if (year in net) net[year] += proceeds - cost - fees;
    }
    return net;
}

// ============================================================================
// DIVIDEND / INCOME TAX
// ============================================================================

/**
 * Calculate tax on dividends and interest income for a fiscal year.
 */

export function calculateDividendTax(
    allTransactions: readonly EnrichedTransaction[],
    fiscalYear: string,
    rules: FiscalYearRules
): TaxableEvent[] {
    const events: TaxableEvent[] = [];

    const incomeTxs = allTransactions.filter(tx => {
        const txYear = getFiscalYearFromDate(tx.transactionDate);
        if (txYear !== fiscalYear) return false;
        if (!tx.isFiscal) return false;
        return tx.type === 'INCOME' || tx.subType === 'DIVIDEND' || tx.subType === 'INTEREST';
    });

    const withheld = withholdingByIncome(allTransactions);

    for (const tx of incomeTxs) {
        // Income kept inside a tax wrapper (PEA, assurance-vie, PER, livret) is not taxed when received:
        // the wrapper's own rules apply on withdrawal, if ever.
        if (!isTaxableWrapper(tx.resolvedWrapperType)) continue;
        // Coins received in kind are no income yet: they are taxed when sold, at no cost (see frCryptoRewards)
        if (tx.instrument?.type === 'crypto' && explicitQuantity(tx) > 0) continue;
        // Signed: a reversed (negative) dividend lowers the year's income instead of adding to it
        const amount = parseFloat(tx.amountPrimary || '0');
        const withholdingTax = parseFloat(tx.taxAmount || '0') + (withheld.get(tx.id) ?? 0);
        const fees = parseFloat(tx.feeAmount || '0');

        let eventType: TaxableEvent['eventType'] = 'other_income';
        if (tx.subType === 'DIVIDEND') eventType = 'dividend';
        else if (tx.subType === 'INTEREST') eventType = 'interest';
        else if (tx.subType === 'STAKING_REWARD') eventType = 'staking_reward';
        else if (tx.rawType?.toLowerCase().includes('dividend')) eventType = 'dividend';
        else if (tx.rawType?.toLowerCase().includes('interest')) eventType = 'interest';
        else if (tx.rawType?.toLowerCase().includes('coupon')) eventType = 'coupon';
        // A crowdfunding loan (or property crowdfunding, sold as bonds) pays interest, whatever the entry called it
        if (isLendingHolding(tx.instrument) && (eventType === 'dividend' || eventType === 'other_income')) eventType = 'interest';

        const isDividend = eventType === 'dividend';

        const missingData = fxFlags(tx);
        const confidence: FiscalConfidence = missingData.length === 0 ? 'determined' : 'estimated';
        const symbol = tx.assetSymbol || tx.instrument?.marketIdentifier.symbol || '';

        events.push({
            transactionIds: [tx.id],
            fiscalYear,
            eventType,
            symbol,
            instrumentName: tx.instrument?.name || tx.label || 'Unknown',
            accountId: tx.accountId,
            wrapperType: tx.resolvedWrapperType,
            grossAmount: amount,
            acquisitionCost: 0,
            taxableAmount: amount, // Gross amount is taxable (PFU or barème applied later)
            fees,
            currency: eventCurrency(tx),
            eventDate: tx.transactionDate,
            confidence,
            explanation: isDividend
                ? `Dividend: ${amount.toFixed(2)} gross. Withholding tax paid: ${withholdingTax.toFixed(2)}. Eligible for 40% abatement if barème chosen.`
                : `Income: ${amount.toFixed(2)}`,
            explanationKey: isDividend ? 'dividend' : 'income',
            explanationParams: { amount, withholding: withholdingTax },
            legalReference: isDividend ? `${CGI_ARTICLES.ART_200_A}` : undefined,
            missingData: missingData.length > 0 ? missingData : undefined,
            withholdingTax,
        });
    }

    return events;
}

// ============================================================================
// PEA WITHDRAWALS — Art. 150-0 A II-2 and 157 5° bis CGI
// ============================================================================

const isPEACashRow = (tx: EnrichedTransaction): boolean => {
    if (tx.instrument) return tx.instrument.type === 'cash';
    const code = (tx.assetSymbol || '').toUpperCase();
    return code === '' || code === (tx.account?.defaultCurrency || 'EUR').toUpperCase();
};

/**
 * Taxable gain of each cash withdrawal from a PEA / PEA-PME during the fiscal year.
 *
 * Gain of a withdrawal = amount withdrawn − net deposits × amount withdrawn / plan value
 * (art. 150-0 A II-2): the withdrawal carries a share of the deposits and a share of the gain,
 * in proportion to the plan's value just before it. The deposits left in the plan then shrink by
 * the share withdrawn.
 *
 * The plan value is the cash (deposits, trades, income) plus the securities at their last traded
 * price: no market quote is stored at past dates, so every event is `estimated`.
 * Before 5 years the gain bears income tax (12.8 %) and the withdrawal closes the plan; after,
 * only social contributions are due. Both are collected by the bank, which reports the gain on the IFU.
 */
export function calculatePEAWithdrawals(
    allTransactions: readonly EnrichedTransaction[],
    fiscalYear: string,
    rules: FiscalYearRules
): TaxableEvent[] {
    const events: TaxableEvent[] = [];
    const yearEnd = new Date(`${parseInt(fiscalYear) + 1}-01-01T00:00:00Z`).getTime();

    const byAccount = new Map<string, EnrichedTransaction[]>();
    for (const tx of allTransactions) {
        if (!isPEAWrapper(tx.resolvedWrapperType)) continue;
        if (new Date(tx.transactionDate).getTime() >= yearEnd) continue;
        const list = byAccount.get(tx.accountId) ?? [];
        list.push(tx);
        byAccount.set(tx.accountId, list);
    }

    for (const accountTxs of byAccount.values()) {
        const sorted = sortChronologically(accountTxs);
        const account = sorted[0].account;
        const openDate = account?.openedAt || sorted[0].transactionDate;
        let netDeposits = 0;
        let cash = 0;
        const holdings = new Map<string, number>();
        const lastPrice = new Map<string, number>();

        for (const tx of sorted) {
            const quantity = resolveQuantity(tx);
            const amount = Math.abs(parseFloat(tx.amountPrimary || '0')) || 0;

            if (isPEACashRow(tx)) {
                if (isBalanceStatement(tx)) { cash = quantity; continue; }
                if (tx.type === 'DEPOSIT' || tx.type === 'INCOME') {
                    cash += amount;
                    if (tx.type === 'DEPOSIT') netDeposits += amount;
                    continue;
                }
                if (tx.type === 'EXPENSE') { cash -= amount; continue; }
                if (tx.type !== 'WITHDRAW') continue;

                let securities = 0;
                for (const [key, held] of holdings) {
                    if (held > QTY_EPSILON) securities += held * (lastPrice.get(key) ?? 0);
                }
                // Never below the amount withdrawn: the plan held at least that much
                const planValue = Math.max(amount, Math.max(0, cash) + securities);
                const depositShare = planValue > 0 ? netDeposits * amount / planValue : 0;
                const gain = amount - depositShare;
                netDeposits = Math.max(0, netDeposits - depositShare);
                cash -= amount;

                if (getFiscalYearFromDate(tx.transactionDate) !== fiscalYear || amount <= 0) continue;

                const rule = getPEATaxRule(openDate, tx.transactionDate, fiscalYear, rules.country);
                const ageYears = planAgeYears(openDate, tx.transactionDate);
                const taxedGain = Math.max(0, gain);
                const missingData = ['pea_valuation_approximated', ...fxFlags(tx)];
                if (!account?.openedAt) missingData.push('pea_open_date_missing');

                events.push({
                    transactionIds: [tx.id],
                    fiscalYear,
                    eventType: 'pea_withdrawal',
                    symbol: account?.name || tx.assetSymbol || '',
                    instrumentName: account?.name || tx.label || '',
                    accountId: tx.accountId,
                    wrapperType: tx.resolvedWrapperType,
                    grossAmount: amount,
                    acquisitionCost: depositShare,
                    taxableAmount: gain,
                    fees: 0,
                    currency: eventCurrency(tx),
                    eventDate: tx.transactionDate,
                    confidence: 'estimated',
                    explanation: `PEA withdrawal: ${amount.toFixed(2)} − (${(netDeposits + depositShare).toFixed(2)} × ${amount.toFixed(2)} / ${planValue.toFixed(2)}) = ${gain.toFixed(2)}`,
                    explanationKey: rule.closesOnWithdrawal ? 'peaBefore5' : 'peaAfter5',
                    explanationParams: {
                        amount, deposits: netDeposits + depositShare, planValue, net: gain, age: ageYears,
                        incomeTaxRate: rule.incomeTaxRate * 100, socialRate: rule.socialRate * 100,
                    },
                    legalReference: rule.legalReference,
                    missingData,
                    incomeTax: taxedGain * rule.incomeTaxRate,
                    socialContributions: taxedGain * rule.socialRate,
                    planAgeYears: ageYears,
                    closesPlan: rule.closesOnWithdrawal,
                });
                continue;
            }

            // Securities: quantities and last traded price, and the cash they move
            const key = tx.instrumentId || tx.assetIsin || symbolOf(tx);
            if (!key) continue;
            const gross = resolveGrossValue(tx, quantity);
            const fees = resolveFee(tx);
            const price = parseFloat(tx.priceUnit || '0');
            if (price > 0) lastPrice.set(key, price);
            else if (quantity > 0 && gross > 0 && (tx.type === 'BUY' || tx.type === 'SELL')) lastPrice.set(key, gross / quantity);
            holdings.set(key, Math.max(0, (holdings.get(key) ?? 0) + quantityDelta(tx)));
            if (tx.type === 'BUY') cash -= gross + fees;
            else if (tx.type === 'SELL') cash += gross - fees;
            else if (tx.type === 'INCOME' && !(tx.subType && quantityDelta(tx) > 0)) cash += amount;
            else if (tx.type === 'EXPENSE') cash -= amount;
        }
    }

    return events;
}

// ============================================================================
// PFU vs BARÈME COMPARISON (Option 2OP)
// ============================================================================

/**
 * Compare PFU (flat tax) vs barème progressif for a fiscal year.
 * This helps the user decide whether to check box 2OP on their declaration.
 *
 * Both totals cover the same thing: the tax due because of these investment revenues (social
 * contributions included). Under the barème that is the income tax with them minus the income tax
 * the household's other income bears anyway. The 2OP option covers securities gains, dividends,
 * interest and coupons together; crypto gains have their own option and stay out.
 */
export function comparePFUvsBareme(
    events: ReadonlyArray<Pick<TaxableEvent, 'eventType' | 'taxableAmount'>>,
    profile: FiscalProfile,
    rules: FiscalYearRules,
    /** Earlier losses still usable this year (see buildTaxSummary) */
    priorLossCarryforward: number = 0
): { pfuTotal: number; baremeTotal: number; recommendation: 'PFU' | 'BAREME' | 'NEUTRAL'; confidence: FiscalConfidence } {
    const shares = profile.fiscalShares || 1;
    const otherIncome = profile.otherTaxableIncome || 0;
    const gainsSocialRate = rules.socialContributions.totalRate;
    const incomeSocialRate = rules.socialContributions.placementIncomeRate ?? gainsSocialRate;

    // Securities: the year's gains and losses net out, then earlier losses apply; a net loss is taxed at 0
    const yearNet = events
        .filter(e => e.eventType === 'capital_gain' || e.eventType === 'capital_loss')
        .reduce((sum, e) => sum + e.taxableAmount, 0);
    const netGains = Math.max(0, yearNet - Math.max(0, priorLossCarryforward));
    const sumOf = (types: TaxableEvent['eventType'][]): number => Math.max(0, events
        .filter(e => types.includes(e.eventType))
        .reduce((sum, e) => sum + e.taxableAmount, 0));
    const dividends = sumOf(['dividend']);
    const interest = sumOf(['interest', 'coupon']);
    const grossRevenue = netGains + dividends + interest;

    // Social contributions are the same whichever option is chosen
    const social = netGains * gainsSocialRate + (dividends + interest) * incomeSocialRate;

    // --- PFU: flat income tax on every item ---
    const pfuTotal = grossRevenue * rules.pfu.irRate + social;

    // --- Barème: 40 % abatement on dividends; the deductible CSG lowers the taxable income ---
    const dividendBase = rules.dividends.hasAbatement ? dividends * (1 - rules.dividends.abatementRate) : dividends;
    const deductibleCSG = grossRevenue * rules.socialContributions.deductibleCSGRate;
    const baremeBase = Math.max(0, netGains + dividendBase + interest - deductibleCSG);
    const irWith = calculateIRPerShare((otherIncome + baremeBase) / shares, rules.year, rules.country) * shares;
    const irWithout = calculateIRPerShare(otherIncome / shares, rules.year, rules.country) * shares;
    const baremeTotal = (irWith - irWithout) + social;

    const confidence: FiscalConfidence = profile.otherTaxableIncome !== undefined ? 'estimated' : 'insufficient_data';

    let recommendation: 'PFU' | 'BAREME' | 'NEUTRAL' = 'NEUTRAL';
    if (confidence !== 'insufficient_data') {
        const diff = pfuTotal - baremeTotal;
        if (Math.abs(diff) < 10) recommendation = 'NEUTRAL';
        else recommendation = diff > 0 ? 'BAREME' : 'PFU';
    }

    return { pfuTotal, baremeTotal, recommendation, confidence };
}

// ============================================================================
// DATA QUALITY ASSESSMENT
// ============================================================================

/**
 * Assess data completeness for reliable fiscal calculations.
 */
export function assessDataCompleteness(
    events: TaxableEvent[]
): TaxSummaryResult['dataQuality'] {
    const totalEvents = events.length;
    let determinedCount = 0;
    let estimatedCount = 0;
    let insufficientCount = 0;
    let complexCount = 0;
    const missingDataSummary: string[] = [];
    const missingDataSet = new Set<string>();

    for (const event of events) {
        switch (event.confidence) {
            case 'determined': determinedCount++; break;
            case 'estimated': estimatedCount++; break;
            case 'insufficient_data': insufficientCount++; break;
            case 'complex': complexCount++; break;
        }
        if (event.missingData) {
            event.missingData.forEach(d => missingDataSet.add(d));
        }
    }

    missingDataSet.forEach(d => missingDataSummary.push(d));

    return {
        totalEvents,
        determinedCount,
        estimatedCount,
        insufficientCount,
        complexCount,
        missingDataSummary,
    };
}

// ============================================================================
// FORM/CASE MAPPING GENERATOR
// ============================================================================

/**
 * Generate form/case mappings from taxable events.
 */
export function generateFormMappings(
    events: TaxableEvent[],
    rules: FiscalYearRules,
    options: {
        /** Earlier securities losses still usable: 3VG is the gain left after them */
        priorLossCarryforward?: number;
        /** Crypto cessions at or under the yearly threshold are exempt: nothing to declare in 3AN/3BN */
        cryptoExempt?: boolean;
    } = {}
): FormCaseMapping[] {
    const mappings: FormCaseMapping[] = [];

    // BOLT OPTIMIZATION:
    // Pre-build O(1) Map for formCases to replace repeated linear .find() calls
    const formCaseMap = new Map(rules.formCases.map(c => [c.caseId, c]));

    // --- CTO: one net result (form 2074), declared as a net gain (3VG) or a net loss (3VH) ---
    const ctoNetOfYear = events
        .filter(e => (e.eventType === 'capital_gain' || e.eventType === 'capital_loss') && isTaxableWrapper(e.wrapperType))
        .reduce((sum, e) => sum + e.taxableAmount, 0);
    const ctoGains = ctoNetOfYear > 0 ? Math.max(0, ctoNetOfYear - Math.max(0, options.priorLossCarryforward ?? 0)) : 0;

    if (ctoGains > 0) {
        const caseDef = formCaseMap.get('3VG');
        if (caseDef) {
            mappings.push({
                form: caseDef.form,
                caseId: '3VG',
                caseDescription: caseDef.descriptionFr,
                value: Math.round(ctoGains),
                confidence: 'determined',
                fiscalYear: rules.year,
                legalReference: caseDef.legalReference,
            });
        }
    }

    // --- CTO net loss of the year (3VH) ---
    const ctoLosses = ctoNetOfYear < 0 ? Math.abs(ctoNetOfYear) : 0;

    if (ctoLosses > 0) {
        const caseDef = formCaseMap.get('3VH');
        if (caseDef) {
            mappings.push({
                form: caseDef.form,
                caseId: '3VH',
                caseDescription: caseDef.descriptionFr,
                value: Math.round(ctoLosses),
                confidence: 'determined',
                fiscalYear: rules.year,
                legalReference: caseDef.legalReference,
            });
        }
    }

    // --- Dividends (2DC) ---
    const totalDividends = events
        .filter(e => e.eventType === 'dividend')
        .reduce((sum, e) => sum + e.grossAmount, 0);

    if (totalDividends > 0) {
        const caseDef = formCaseMap.get('2DC');
        if (caseDef) {
            mappings.push({
                form: caseDef.form,
                caseId: '2DC',
                caseDescription: caseDef.descriptionFr,
                value: Math.round(totalDividends),
                confidence: 'determined',
                fiscalYear: rules.year,
            });
        }
    }

    // --- Interest, coupons and other fixed-income products (2TR): crowdfunding loans, bonds, taxed savings ---
    const totalInterest = events
        .filter(e => e.eventType === 'interest' || e.eventType === 'coupon')
        .reduce((sum, e) => sum + e.grossAmount, 0);

    if (totalInterest > 0) {
        const caseDef = formCaseMap.get('2TR');
        if (caseDef) {
            mappings.push({
                form: caseDef.form,
                caseId: '2TR',
                caseDescription: caseDef.descriptionFr,
                value: Math.round(totalInterest),
                confidence: 'determined',
                fiscalYear: rules.year,
            });
        }
    }

    // --- Crypto: one net result (form 2086): net gain (3AN) or net loss (3BN), none when exempt ---
    const cryptoNet = options.cryptoExempt ? 0 : events
        .filter(e => e.eventType === 'crypto_gain' || e.eventType === 'crypto_loss')
        .reduce((sum, e) => sum + e.taxableAmount, 0);
    const cryptoGains = cryptoNet > 0 ? cryptoNet : 0;
    // The net result is as sure as its least sure cession: determined only when every portfolio was valued at market
    const cryptoEvents = events.filter(e => e.eventType === 'crypto_gain' || e.eventType === 'crypto_loss');
    const cryptoConfidence: FiscalConfidence = cryptoEvents.some(e => e.confidence === 'insufficient_data')
        ? 'insufficient_data'
        : cryptoEvents.every(e => e.confidence === 'determined') ? 'determined' : 'estimated';

    if (cryptoGains > 0) {
        const caseDef = formCaseMap.get('3AN');
        if (caseDef) {
            mappings.push({
                form: caseDef.form,
                caseId: '3AN',
                caseDescription: caseDef.descriptionFr,
                value: Math.round(cryptoGains),
                confidence: cryptoConfidence,
                fiscalYear: rules.year,
                legalReference: caseDef.legalReference,
            });
        }
    }

    // --- Crypto net loss (3BN) ---
    const cryptoLosses = cryptoNet < 0 ? Math.abs(cryptoNet) : 0;

    if (cryptoLosses > 0) {
        const caseDef = formCaseMap.get('3BN');
        if (caseDef) {
            mappings.push({
                form: caseDef.form,
                caseId: '3BN',
                caseDescription: caseDef.descriptionFr,
                value: Math.round(cryptoLosses),
                confidence: cryptoConfidence,
                fiscalYear: rules.year,
                legalReference: caseDef.legalReference,
            });
        }
    }

    return mappings;
}

// ============================================================================
// MAIN AGGREGATION — Build TaxSummaryResult
// ============================================================================

/**
 * Build a complete TaxSummaryResult from the prepared journal (`taxInput`), amounts in EUR.
 * This is the main entry point for the tax engine.
 */
export function buildTaxSummary(
    rows: readonly EnrichedTransaction[],
    fiscalYear: string,
    profile: FiscalProfile,
    country: string = 'FR',
    options: TaxSummaryOptions = {}
): TaxSummaryResult {
    const rules = getFiscalRulesOrThrow(fiscalYear, country);

    // --- Compute each category ---
    const { within } = options;
    const kept = (events: TaxableEvent[]): TaxableEvent[] => (within ? events.filter(({ eventDate }) => within(eventDate)) : events);
    const ctoEvents = kept(calculateCTOCapitalGains(rows, fiscalYear));
    const crypto = frCryptoGains(rows, fiscalYear, options.cryptoPriceAt);
    const cryptoEvents = kept(crypto.events);
    const incomeEvents = kept(calculateDividendTax(rows, fiscalYear, rules));
    const peaEvents = kept(calculatePEAWithdrawals(rows, fiscalYear, rules));

    // All events combined
    const allEvents = [...ctoEvents, ...cryptoEvents, ...incomeEvents, ...peaEvents];
    const dataQuality = assessDataCompleteness(allEvents);

    // --- CTO aggregation ---
    const ctoGains = ctoEvents.filter(e => e.taxableAmount > 0).reduce((s, e) => s + e.taxableAmount, 0);
    const ctoLosses = Math.abs(ctoEvents.filter(e => e.taxableAmount < 0).reduce((s, e) => s + e.taxableAmount, 0));
    const ctoNet = ctoGains - ctoLosses;

    // Loss carryforward handling: a loss can only be used in the following `maxYears` years
    const oldestUsableYear = parseInt(fiscalYear, 10) - rules.lossCarryforward.maxYears;
    const priorLossCarryforward = profile.lossCarryforwards
        ? Object.entries(profile.lossCarryforwards)
            .filter(([year]) => {
                const lossYear = parseInt(year, 10);
                return Number.isFinite(lossYear) && lossYear >= oldestUsableYear && lossYear < parseInt(fiscalYear, 10);
            })
            .reduce((sum, [, v]) => sum + v, 0)
        : 0;
    const lossesApplied = ctoNet > 0 ? Math.min(ctoNet, priorLossCarryforward) : 0;
    const remainingCarryforward = ctoNet < 0
        ? priorLossCarryforward + Math.abs(ctoNet)
        : priorLossCarryforward - lossesApplied;

    // --- Crypto aggregation ---
    const cryptoTotalCessions = cryptoEvents.reduce((s, e) => s + e.grossAmount, 0);
    const cryptoExceedsThreshold = cryptoTotalCessions > rules.crypto.exemptionThreshold;
    const formMappings = generateFormMappings(allEvents, rules, {
        priorLossCarryforward,
        cryptoExempt: !cryptoExceedsThreshold,
    });
    const cryptoGains = cryptoEvents.filter(e => e.taxableAmount > 0).reduce((s, e) => s + e.taxableAmount, 0);
    const cryptoLosses = Math.abs(cryptoEvents.filter(e => e.taxableAmount < 0).reduce((s, e) => s + e.taxableAmount, 0));
    const cryptoNet = cryptoGains - cryptoLosses;

    // --- Income aggregation ---
    const totalDividends = incomeEvents.filter(e => e.eventType === 'dividend').reduce((s, e) => s + e.taxableAmount, 0);
    const totalInterest = incomeEvents.filter(e => e.eventType === 'interest').reduce((s, e) => s + e.taxableAmount, 0);
    const totalCoupons = incomeEvents.filter(e => e.eventType === 'coupon').reduce((s, e) => s + e.taxableAmount, 0);

    return {
        fiscalYear,
        cto: {
            totalGains: ctoGains,
            totalLosses: ctoLosses,
            netResult: ctoNet,
            lossCarryforward: priorLossCarryforward,
            lossesApplied,
            remainingCarryforward,
            events: ctoEvents,
        },
        income: {
            totalDividends,
            totalInterest,
            totalCoupons,
            withholdingTaxPaid: incomeEvents.reduce((s, e) => s + Math.abs(e.withholdingTax ?? 0), 0),
            events: incomeEvents,
        },
        crypto: {
            totalCessions: cryptoTotalCessions,
            totalGains: cryptoGains,
            totalLosses: cryptoLosses,
            netResult: cryptoNet,
            exceedsThreshold: cryptoExceedsThreshold,
            thresholdAmount: rules.crypto.exemptionThreshold,
            events: cryptoEvents,
            causes: Object.fromEntries([...crypto.causes].map(([key, ids]) => [key, [...ids]])),
            missingPrices: crypto.missingPrices,
        },
        pea: {
            withdrawals: peaEvents,
            taxableGain: peaEvents.reduce((s, e) => s + Math.max(0, e.taxableAmount), 0),
            incomeTax: peaEvents.reduce((s, e) => s + (e.incomeTax ?? 0), 0),
            socialContributions: peaEvents.reduce((s, e) => s + (e.socialContributions ?? 0), 0),
        },
        formMappings,
        dataQuality,
    };
}
