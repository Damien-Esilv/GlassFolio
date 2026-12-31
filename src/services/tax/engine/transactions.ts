/**
 * What every jurisdiction needs from the journal before applying its rules (Epic E55 — TGLA-354): amounts in the tax
 * currency at the rate of each operation's day, the tax class of each asset, and transfers between the user's own
 * accounts recognised as neutral. Pure functions.
 */
import type { Account, Institute, Instrument, UnifiedTransaction } from '../../../types/types.backend';
import type { EnrichedTransaction } from '../../fiscal/taxEngine';
import type { CryptoPriceLookup } from './cryptoRows';

export type { EnrichedTransaction };

/** Value of one unit of `currency` in the tax currency on `date` (YYYY-MM-DD); `estimated` when not that day's rate. */
export type RateLookup = (currency: string, date: string) => { rate: number; estimated: boolean } | undefined;

/** How the tax rules see an asset. */
export type TaxAssetClass = 'securities' | 'crypto' | 'movable' | 'realEstate' | 'cash';

export function taxClassOf(instrument: Pick<Instrument, 'type'> | undefined): TaxAssetClass {
    switch (instrument?.type) {
        case 'crypto': return 'crypto';
        case 'cash': return 'cash';
        case 'precious_metal':
        case 'collectible':
        case 'vehicle': return 'movable';
        case 'real_estate': return 'realEstate';
        default: return 'securities';
    }
}

/**
 * Sales of the year whose asset has no known tax nature (no instrument, or of type "other"). They are computed as
 * securities; the report asks the user to say what the asset is.
 */
export function unclassifiedDisposals(rows: readonly EnrichedTransaction[], inYear: (date: string) => boolean): string[] {
    return rows
        .filter(tx => tx.isFiscal && tx.type === 'SELL' && inYear(tx.transactionDate) && (!tx.instrument || tx.instrument.type === 'other'))
        .map(tx => tx.id);
}

/** Crowdfunding loans and property crowdfunding (TGLA-281): what they pay is interest, never a dividend. */
export function isLendingHolding(instrument: Pick<Instrument, 'details'> | undefined): boolean {
    const details = instrument?.details;
    return details?.kind === 'private_equity' && (details.vehicle === 'crowdfunding_loan' || details.vehicle === 'crowdfunding_real_estate');
}

const scaleDecimal = (value: string | undefined, rate: number): string | undefined => {
    if (value === undefined || value === '') return value;
    const n = parseFloat(value);
    return Number.isFinite(n) ? String(n * rate) : value;
};

/** The cost a statement or a wallet balance gives to the difference it records, in the row's currency like its amounts. */
function scaleCostDelta(metadata: UnifiedTransaction['metadata'], rate: number): UnifiedTransaction['metadata'] {
    const cost = metadata?.costDelta;
    if (typeof cost === 'number') return { ...metadata, costDelta: cost * rate };
    if (typeof cost === 'string') return { ...metadata, costDelta: scaleDecimal(cost, rate) };
    return metadata;
}

/** A row read on a blockchain carries quantities only: it has nothing to convert. */
const carriesAmount = (tx: EnrichedTransaction): boolean =>
    [tx.amountPrimary, tx.priceUnit, tx.feeAmount, tx.taxAmount, tx.metadata?.costDelta].some(value => Boolean(parseFloat(String(value ?? ''))));

/** Currency a row's amounts are written in: its own, else its account's, else its instrument's. */
export function rowCurrency(tx: Pick<EnrichedTransaction, 'originalCurrency' | 'account' | 'instrument'>): string {
    return (tx.originalCurrency || tx.account?.defaultCurrency || tx.instrument?.denominationCurrency || 'EUR').toUpperCase();
}

/**
 * What changes in a row whose amounts go to `goal` at the rate of the operation's day; quantities are left as they are. A
 * row whose own `fxRate` converts it to its account's currency, when that currency is the goal, uses that rate. A row
 * without a rate keeps its amounts and is marked `missing`.
 */
function amountsIn(goal: string, tx: EnrichedTransaction, lookup?: RateLookup): Partial<EnrichedTransaction> {
    const currency = rowCurrency(tx);
    if (currency === goal) return { fxStatus: 'eur' };
    if (!carriesAmount(tx)) return { fxStatus: 'converted' };
    const ownRate = parseFloat(tx.fxRate || '');
    const accountInTarget = (tx.account?.defaultCurrency || 'EUR').toUpperCase() === goal;
    let rate: number | undefined;
    let estimated = false;
    if (tx.originalCurrency && accountInTarget && Number.isFinite(ownRate) && ownRate > 0) {
        rate = ownRate;
    } else {
        const found = lookup?.(currency, tx.transactionDate.slice(0, 10));
        if (found && found.rate > 0) {
            rate = found.rate;
            estimated = found.estimated;
        }
    }
    if (rate === undefined) return { fxStatus: 'missing' };
    // A fee paid in another asset (e.g. BNB) is not an amount of this currency
    const feeInCurrency = !tx.feeAsset || tx.feeAsset.toUpperCase() === currency;
    return {
        amountPrimary: scaleDecimal(tx.amountPrimary, rate) ?? tx.amountPrimary,
        priceUnit: scaleDecimal(tx.priceUnit, rate),
        feeAmount: feeInCurrency ? scaleDecimal(tx.feeAmount, rate) : tx.feeAmount,
        feeAsset: feeInCurrency && tx.feeAsset ? goal : tx.feeAsset,
        taxAmount: scaleDecimal(tx.taxAmount, rate),
        metadata: scaleCostDelta(tx.metadata, rate),
        fxStatus: estimated ? 'estimated' : 'converted',
    };
}

/** `missing` keys a row's conversion adds to the lines built from it. */
export function fxMissing(tx: EnrichedTransaction): string[] {
    if (tx.fxStatus === 'missing') return ['fx_rate_missing'];
    if (tx.fxStatus === 'estimated') return ['fx_rate_estimated'];
    return [];
}

/** The journal and what its operations refer to, as they are stored. */
export interface TaxJournal {
    transactions: readonly UnifiedTransaction[];
    accounts: readonly Account[];
    institutes: readonly Institute[];
    instruments: readonly Instrument[];
}

/** What a jurisdiction computes a report from: the whole journal, never only the year (pools need the history). */
export interface TaxComputationInput extends TaxJournal {
    /** Each operation with its account, its institution and its asset, amounts in the currency of the report */
    rows: readonly EnrichedTransaction[];
    /** Market price of one unit of a cryptoasset in the report's currency, on a day */
    cryptoPriceAt?: CryptoPriceLookup;
}

/**
 * The journal, ready for the rules of a country whose tax is in `currency`. The longest part of a report over years of
 * operations: it is done once, and every rule reads the same rows. `lookup`: value of a currency in this one, on a day.
 */
export function taxInput(journal: TaxJournal, currency: string, lookup?: RateLookup): TaxComputationInput {
    const goal = currency.toUpperCase();
    const accounts = new Map(journal.accounts.map(account => [account.id, account]));
    const institutes = new Map(journal.institutes.map(institute => [institute.id, institute]));
    const instruments = new Map(journal.instruments.map(instrument => [instrument.id, instrument]));
    const rows = journal.transactions.map(tx => {
        const account = tx.accountId ? accounts.get(tx.accountId) : undefined;
        const row: EnrichedTransaction = {
            ...tx,
            account,
            institute: account?.instituteId ? institutes.get(account.instituteId) : undefined,
            instrument: tx.instrumentId ? instruments.get(tx.instrumentId) : undefined,
            resolvedWrapperType: account?.wrapperType,
        };
        return Object.assign(row, amountsIn(goal, row, lookup));
    });
    return { ...journal, rows };
}

/** The key an asset is pooled under, across every account of the taxpayer. */
export function assetKey(tx: EnrichedTransaction): string {
    return tx.instrumentId || (tx.assetSymbol || tx.instrument?.marketIdentifier.symbol || '').toUpperCase();
}

export const dayOf = (date: string): string => date.slice(0, 10);
