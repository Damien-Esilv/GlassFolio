/**
 * An operation written in another currency than its position (Epic E55 — TGLA-360): bitcoins paid in dollars, in an
 * account in euros. The ledger adds amounts of one currency only, so the row keeps what one unit of its own was worth
 * that day in the currency of its position (`metadata.positionRate`). For the display: the tax engine reads its own rates.
 */
import { VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import type { UnifiedTransaction } from '../../types/types.backend';
import { currencyService, getFallbackExchangeRate } from '../currencyService';
import type { HistoricalRateLookup } from '../currencyService';
import { db } from '../db';

/** An import never waits longer than this for a rate: the last one known then serves. */
const MAX_WAIT_MS = 8_000;

const isCurrency = (code: string): boolean => (VALID_FIAT_CURRENCIES as readonly string[]).includes(code);
const carriesMoney = (tx: UnifiedTransaction): boolean => [tx.amountPrimary, tx.priceUnit, tx.feeAmount].some(value => Boolean(parseFloat(value ?? '')));

/** Daily rates of some currencies in another one, or undefined when they cannot be had in time. */
export async function ratesTo(target: string, currencies: string[]): Promise<HistoricalRateLookup | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), MAX_WAIT_MS); });
    try {
        return await Promise.race([currencyService.getHistoricalRatesTo(target, currencies), tooLong]);
    } catch {
        return undefined;
    } finally {
        clearTimeout(timer);
    }
}

/** The rows, each with the rate of its day when its currency is not the one of its position. */
export async function withPositionRates(rows: UnifiedTransaction[]): Promise<UnifiedTransaction[]> {
    const accounts = new Map(db.getAccounts().map(account => [account.id, account]));
    const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
    const pairOf = (tx: UnifiedTransaction): { from: string; to: string } | undefined => {
        const instrument = instruments.get(tx.instrumentId);
        const accountCurrency = accounts.get(tx.accountId)?.defaultCurrency;
        const from = (tx.originalCurrency || accountCurrency || instrument?.denominationCurrency || 'EUR').toUpperCase();
        const to = (instrument?.denominationCurrency || accountCurrency || 'EUR').toUpperCase();
        return from !== to && isCurrency(from) && isCurrency(to) && carriesMoney(tx) ? { from, to } : undefined;
    };

    const wanted = new Map<string, Set<string>>();
    for (const tx of rows) {
        const pair = pairOf(tx);
        if (pair) wanted.set(pair.to, (wanted.get(pair.to) ?? new Set()).add(pair.from));
    }
    if (wanted.size === 0) return rows;
    const lookups = new Map(await Promise.all([...wanted].map(async ([to, from]) => [to, await ratesTo(to, [...from])] as const)));

    return rows.map(tx => {
        const pair = pairOf(tx);
        if (!pair) return tx;
        const found = lookups.get(pair.to)?.(pair.from, tx.transactionDate.slice(0, 10));
        const rate = found && found.rate > 0 ? found.rate : getFallbackExchangeRate(pair.from, pair.to);
        return { ...tx, metadata: { ...tx.metadata, positionRate: rate } };
    });
}
