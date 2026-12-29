/**
 * How the rules of every country read a row of cryptoassets (Epic E55 — TGLA-354), whether it comes from a file, an
 * entry or a blockchain: what it moves, and whether its value is a price paid or only the price of the day.
 */
import { chainOf } from '../../portfolio/ownTransfers';
import { getAdjustmentDirection, isBalanceStatement, resolveGrossValue, resolveQuantity, swapIdOf } from '../../portfolio/positionLedger';
import type { EnrichedTransaction } from './transactions';

/** Market price of one unit of a cryptoasset on a day (YYYY-MM-DD), in the currency of the tax */
export type CryptoPriceLookup = (symbol: string, day: string) => number | undefined;

/** A price no source gives on a day where the calculation needs it: the user can type it */
export interface MissingPrice {
    symbol: string;
    day: string;
}

export const coinSymbol = (tx: Pick<EnrichedTransaction, 'assetSymbol' | 'instrument'>): string => (tx.assetSymbol || tx.instrument?.marketIdentifier.symbol || '').toUpperCase();

const ADJUSTMENTS = new Set(['BALANCE_ADJUSTMENT', 'SNAPSHOT_ADJUSTMENT']);

/** The difference between the journal and a statement or a wallet: its direction, or null for any other row. */
export function adjustmentOf(tx: EnrichedTransaction): 'increase' | 'decrease' | null {
    if (!ADJUSTMENTS.has(tx.type) || isBalanceStatement(tx)) return null;
    const direction = getAdjustmentDirection(tx);
    return direction === 'none' ? null : direction;
}

/** Rows a calculation reads: operations that count for tax, and the differences statements recorded. */
export const countsForTax = (tx: EnrichedTransaction): boolean => tx.isFiscal || adjustmentOf(tx) !== null;

/** Quantity written on the row itself, 0 when it only carries an amount of money. */
export const explicitQuantity = (tx: Pick<EnrichedTransaction, 'quantity'>): number => Math.abs(parseFloat(tx.quantity ?? '')) || 0;

/** The legs of each exchange: those that share an exchange id, else those an account recorded at the same moment. */
export function swapLegs(rows: readonly EnrichedTransaction[]): EnrichedTransaction[][] {
    const groups = new Map<string, EnrichedTransaction[]>();
    for (const tx of rows) {
        if (tx.type !== 'SWAP') continue;
        const key = swapIdOf(tx) ?? `${tx.accountId}|${tx.transactionDate}`;
        groups.set(key, [...(groups.get(key) ?? []), tx]);
    }
    return [...groups.values()];
}

/** The coin given in an exchange has a negative quantity. */
export const isGiven = (tx: Pick<EnrichedTransaction, 'quantity' | 'amountPrimary'>): boolean => parseFloat(tx.quantity || tx.amountPrimary || '0') < 0;

/**
 * The exchanges the journal tells by half. `unreadable`: nothing says which coin was given (older imports dropped the
 * sign), so they cannot move anything. `oneSided`: the other coin is one the app does not follow.
 */
export function halfToldSwaps(rows: readonly EnrichedTransaction[]): { unreadable: ReadonlySet<string>; oneSided: ReadonlySet<string> } {
    const unreadable = new Set<string>();
    const oneSided = new Set<string>();
    for (const legs of swapLegs(rows)) {
        const given = legs.filter(isGiven).length;
        if (given > 0 && given < legs.length) continue;
        const kind = given === 0 && !swapIdOf(legs[0]) ? unreadable : oneSided;
        legs.forEach(tx => kind.add(tx.id));
    }
    return { unreadable, oneSided };
}

/**
 * Whether the value of a purchase or a deposit is what the user says was paid. The amount a file gives to a deposit is
 * the price of that day, not a price paid.
 */
export const isStatedCost = (tx: EnrichedTransaction): boolean =>
    tx.type === 'BUY' || tx.sourceOrigin === 'MANUAL' || tx.version > 1 || chainOf(tx) !== undefined;

/**
 * Value written on a row, in the currency of the tax: undefined when there is none. Without a quantity nor a price, the
 * amount is the number of coins (statements with a single column).
 */
export function statedValue(tx: EnrichedTransaction): number | undefined {
    if (explicitQuantity(tx) === 0 && !(parseFloat(tx.priceUnit ?? '') > 0)) return undefined;
    const value = resolveGrossValue(tx, resolveQuantity(tx));
    return value > 0 ? value : undefined;
}
