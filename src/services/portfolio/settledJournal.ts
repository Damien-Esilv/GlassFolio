/**
 * The stored journal, ready to be replayed into positions: with the money its operations moved (TGLA-375, see
 * `cashSettlement.ts`). Everything that says what an account holds reads it from here; what reads operations (tax,
 * realized gains, lists) keeps the journal as it is stored.
 */
import type { UnifiedTransaction } from '../../types/types.backend';
import { db } from '../db';
import { ratesTo } from '../currencyService';
import { derived } from '../storage/derived';
import { sortChronologically } from './positionLedger';
import { unratedMoves, withCashSettlements, type CashContext, type UnratedMove } from './cashSettlement';

const contextOf = (): CashContext => ({ accounts: db.getAccounts(), batches: db.getImportBatches(), instruments: db.getInstruments() });

const settled = derived((accountId?: string) =>
    withCashSettlements(accountId === undefined ? db.getUnifiedTransactions() : db.getUnifiedTransactionsByAccount(accountId), contextOf()));

/** The rows to replay, of one account or of all of them, in chronological order. */
export const readSettledJournal = derived((accountId?: string): readonly UnifiedTransaction[] => sortChronologically(settled(accountId)));

/** Whether an operation of the journal moves money its row does not. */
export const hasCashSettlements = (): boolean => settled() !== db.getUnifiedTransactions();

/** Operations that take their money out of a line in another currency, the rate of their day still to be found. */
export const readUnratedMoves = (): UnratedMove[] => unratedMoves(db.getUnifiedTransactions(), contextOf());

/**
 * Keeps with each operation what its currency was worth that day in the one it was paid with (`metadata.cashRate`). A
 * rate nobody could give is not kept: a fixed one serves meanwhile, and the next recalculation asks again.
 */
export async function rateCashMoves(moves: readonly UnratedMove[]): Promise<void> {
    const wanted = new Map<string, Set<string>>();
    for (const { from, to } of moves) wanted.set(to, (wanted.get(to) ?? new Set<string>()).add(from));
    const lookups = new Map(await Promise.all([...wanted].map(async ([to, from]) => [to, await ratesTo(to, [...from])] as const)));

    const rates = new Map<string, { currency: string; rate: number }>();
    for (const { id, from, to, day } of moves) {
        const found = lookups.get(to)?.(from, day);
        if (found && found.rate > 0 && !found.estimated) rates.set(id, { currency: to, rate: found.rate });
    }
    if (rates.size === 0) return;
    // Read again: the journal may have changed while the rates were looked up
    db.saveUnifiedTransactions(db.getUnifiedTransactions().map(row => {
        const cashRate = rates.get(row.id);
        return cashRate ? { ...row, metadata: { ...row.metadata, cashRate } } : row;
    }));
}
