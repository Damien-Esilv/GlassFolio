/**
 * Import history view (TGLA-268): manual entries are shown in groups instead of one row each.
 *
 * One timeline for every account, in the order things were recorded. Consecutive manual entries form a group,
 * which closes when a file, AI or sync import comes in between, or when the calendar month changes.
 * So someone who only types by hand gets one group per month, and a CSV imported mid-month splits that month in two.
 */

import type { ImportBatch, UnifiedTransaction } from '../../types/types.backend';
import { db, delay } from '../db';
import { isManualEntryBatch, isStoredInUnits, type ManualEntryKind } from './manualEntryService';

export interface ManualEntryGroup {
    kind: 'manual_group';
    /** Stable id: the id of the group's first entry. */
    id: string;
    /** Entries of the group, newest first. */
    batches: ImportBatch[];
    /** When the first and last entries were recorded (ISO). */
    firstAt: string;
    lastAt: string;
    /** Accounts the entries were recorded on, without repeats. */
    accountIds: string[];
    /** Operations still recorded (undone entries left out). */
    activeCount: number;
}

export type ImportHistoryItem = { kind: 'batch'; batch: ImportBatch } | ManualEntryGroup;

/** Calendar month of an instant, in the user's time zone. */
const monthOf = (iso: string): string => {
    const date = new Date(iso);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

const byImportedAt = (a: ImportBatch, b: ImportBatch): number => a.importedAt.localeCompare(b.importedAt) || a.id.localeCompare(b.id);

const toGroup = (entries: ImportBatch[]): ManualEntryGroup => ({
    kind: 'manual_group',
    id: entries[0].id,
    batches: [...entries].reverse(),
    firstAt: entries[0].importedAt,
    lastAt: entries[entries.length - 1].importedAt,
    accountIds: [...new Set(entries.map(batch => batch.accountId))],
    activeCount: entries.filter(batch => batch.status !== 'rolled_back').reduce((sum, batch) => sum + batch.transactionCount, 0),
});

/** Groups the manual entries of the history; returns the items newest first. */
export function groupImportHistory(batches: ImportBatch[]): ImportHistoryItem[] {
    const items: ImportHistoryItem[] = [];
    let open: ImportBatch[] = [];
    const close = (): void => {
        if (open.length > 0) items.push(toGroup(open));
        open = [];
    };

    for (const batch of [...batches].sort(byImportedAt)) {
        if (!isManualEntryBatch(batch)) {
            close();
            items.push({ kind: 'batch', batch });
            continue;
        }
        if (open.length > 0 && monthOf(open[0].importedAt) !== monthOf(batch.importedAt)) close();
        open.push(batch);
    }
    close();
    return items.reverse();
}

/** What a manual entry did, read back from its operation. */
export interface ManualEntrySummary {
    batchId: string;
    kind: ManualEntryKind | 'other';
    /** Day of the operation (YYYY-MM-DD). */
    date: string;
    symbol: string;
    label: string;
    quantity?: number;
    price?: number;
    /** Gross amount, always positive; 0 for units whose price nobody gave. */
    amount: number;
    fees?: number;
    currency: string;
}

const kindOf = (tx: UnifiedTransaction): ManualEntrySummary['kind'] => {
    switch (tx.type) {
        case 'BUY': return 'buy';
        case 'SELL': return 'sell';
        case 'INCOME': return tx.subType === 'INTEREST' ? 'interest' : 'dividend';
        case 'EXPENSE': return 'fee';
        case 'DEPOSIT': return 'deposit';
        case 'WITHDRAW': return 'withdrawal';
        default: return 'other';
    }
};

const numberOf = (value: string | undefined): number | undefined => {
    if (value === undefined || value === '') return undefined;
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : undefined;
};

/** Reads what each manual entry recorded. Entries whose operation was undone are left out. */
export async function getManualEntrySummaries(batchIds: string[]): Promise<Record<string, ManualEntrySummary>> {
    await delay(50);
    const wanted = new Set(batchIds);
    const summaries: Record<string, ManualEntrySummary> = {};
    for (const tx of db.getUnifiedTransactions()) {
        if (!wanted.has(tx.batchId) || summaries[tx.batchId]) continue;
        const account = db.getAccountById(tx.accountId);
        const kind = kindOf(tx);
        const inUnits = kind !== 'other' && isStoredInUnits(tx, kind);
        summaries[tx.batchId] = {
            batchId: tx.batchId,
            kind,
            date: tx.transactionDate.slice(0, 10),
            symbol: tx.assetSymbol ?? '',
            label: tx.label ?? tx.rawLabel ?? '',
            ...(inUnits ? { quantity: numberOf(tx.quantity), price: numberOf(tx.priceUnit) } : {}),
            amount: Math.abs(numberOf(tx.amountPrimary) ?? 0),
            ...(numberOf(tx.feeAmount) ? { fees: numberOf(tx.feeAmount) } : {}),
            currency: tx.originalCurrency ?? account?.defaultCurrency ?? 'EUR',
        };
    }
    return summaries;
}
