/**
 * Tax withheld on dividends and interest (Epic E55 — TGLA-360). Most files write it on the income itself (`taxAmount`);
 * some brokers write it on a line of its own, next to the income and sometimes later, with refunds and corrections. Each
 * line goes here with the income it was taken from, so the gross amount and the tax are both declared. Pure functions.
 */
import { dayOf, type EnrichedTransaction } from './transactions';

/** A correction can come months after the income */
export const LATEST_CORRECTION_DAYS = 366;
/** A tax is sometimes booked a few days before the income */
const EARLIEST_DAYS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const isWithholding = (tx: EnrichedTransaction): boolean => tx.type === 'EXPENSE' && tx.subType === 'WITHHOLDING_TAX';
const isIncome = (tx: EnrichedTransaction): boolean => tx.type === 'INCOME' || tx.subType === 'DIVIDEND' || tx.subType === 'INTEREST';
const sourceOf = (tx: EnrichedTransaction): string => `${tx.accountId}|${tx.instrumentId || (tx.assetSymbol ?? '').toUpperCase()}`;
const timeOf = (tx: EnrichedTransaction): number => Date.parse(`${dayOf(tx.transactionDate)}T00:00:00Z`);
const amountOf = (tx: EnrichedTransaction): number => parseFloat(tx.amountPrimary ?? '') || 0;

/** Tax written on lines of its own, by the id of the income it was taken from. */
export function withholdingByIncome(rows: readonly EnrichedTransaction[]): ReadonlyMap<string, number> {
    const taxes = rows.filter(isWithholding);
    if (taxes.length === 0) return new Map();
    // Where money paid is negative, a positive line gives some back; a file without signs only has taxes paid
    const signed = new Set(taxes.filter(tx => amountOf(tx) < 0).map(tx => tx.batchId));
    const incomes = new Map<string, EnrichedTransaction[]>();
    for (const tx of rows) {
        if (!isIncome(tx)) continue;
        const source = sourceOf(tx);
        const known = incomes.get(source);
        if (known) known.push(tx);
        else incomes.set(source, [tx]);
    }

    const withheld = new Map<string, number>();
    for (const tax of taxes) {
        let nearest: { id: string; distance: number } | undefined;
        for (const income of incomes.get(sourceOf(tax)) ?? []) {
            const days = (timeOf(tax) - timeOf(income)) / DAY_MS;
            if (days > LATEST_CORRECTION_DAYS || days < -EARLIEST_DAYS) continue;
            // The last one before the tax; one that comes after it only when there is none
            const distance = days >= 0 ? days : LATEST_CORRECTION_DAYS - days;
            if (!nearest || distance < nearest.distance) nearest = { id: income.id, distance };
        }
        if (!nearest) continue;
        const paid = signed.has(tax.batchId) ? -amountOf(tax) : Math.abs(amountOf(tax));
        withheld.set(nearest.id, (withheld.get(nearest.id) ?? 0) + paid);
    }
    return new Map([...withheld].filter(([, amount]) => amount > 0.005));
}
