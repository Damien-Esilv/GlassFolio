/**
 * Operations of a securities account or a PEA read by a sync (Epic E55 — TGLA-360), next to its positions.
 *
 * - The bank's positions stay the source of truth: the operations say how the account got there, and what they do not
 *   explain is left to the usual reconciliation.
 * - The first read lays the operations out from an opening position, the day before the oldest one: what the bank holds
 *   today minus what moved since, at the cost that leads to the cost the bank gives.
 * - A purchase does not take its money out of the cash line of a journal: here, a settlement row a day does, so the
 *   money paid in and the shares it bought are never counted together.
 * - An account another source already filled (a file, manual entries) keeps its rows: the operations go on from its last
 *   day.
 * - The last 45 days are alive, like those of a checking account (`cashHistory.ts`). What the user changed or deleted
 *   stays so.
 */
import type { NormalizedActivity, NormalizedHolding } from '../../types/connections';
import type { UnifiedTransaction } from '../../types/types.backend';
import { decimalText } from '../../utils/decimal';
import { computeFileHash } from '../core/transactionManager';
import { db } from '../db';
import { commitBatch } from '../import/importManager';
import { removeInstruments } from '../import/instrumentDrafts';
import { applyTransaction, buildLedger, emptyLedgerState, quantityDelta, quantityTolerance, sortChronologically, type LedgerState } from '../portfolio/positionLedger';
import { CASH_BALANCE_TOLERANCE, dayOf, shiftDay, type OperationsWindow } from './cashHistory';
import { balanceRow, commitBalanceRows, markAlreadyStored, stageActivities } from './syncRows';
import { ADJUSTMENT_TYPES, assetKeyOf, assetKeyReader, connectionBatchIds, mergeHoldings, resolveInstrument, today, type AccountRunContext } from './syncShared';
import { ConnectorError, type MarketOperation, type MarketOperationsRead } from './types';

/** The bank's average cost and the one of the operations are the same cost, one of them rounded or without the fees. */
const SAME_COST_SHARE = 0.01;

export interface MarketHistoryResult {
    imported: number;
    skippedDuplicates: number;
    updated: number;
    removed: number;
    batchId?: string;
    /** Whether rows were written or removed since the positions were last worked out. */
    changed: boolean;
    operationsFrom: string;
    lastActivityDate?: string;
    /** Purchases and sales left out: the bank does not say how many shares. */
    incomplete: number;
}

const later = (a: string, b: string): string => (a > b ? a : b);
const cents = (value: number): number => Math.round(value * 100) / 100;
const isUsers = (row: UnifiedTransaction): boolean => (row.version ?? 1) > 1;
const isSettlement = (row: UnifiedTransaction): boolean => row.metadata?.cashSettlement === true;
/** A row that only brings the journal to a balance of the bank, with no operation behind it. */
const isDifference = (row: UnifiedTransaction): boolean =>
    row.isSynthetic && ADJUSTMENT_TYPES.has(row.type) && row.metadata?.openingBalance !== true && !isSettlement(row);

const batchName = (kind: string): string => `batch-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function sameOperation(row: UnifiedTransaction, activity: NormalizedActivity): boolean {
    return row.type === activity.type && dayOf(row.transactionDate) === dayOf(activity.date)
        && Number(row.amountPrimary) === Number(activity.amount) && Number(row.quantity ?? 0) === Number(activity.quantity ?? 0);
}

/** Changes some rows (or removes them, null) in one write. */
function rewrite(changes: ReadonlyMap<string, UnifiedTransaction | null>): void {
    if (changes.size === 0) return;
    db.saveUnifiedTransactions(db.getUnifiedTransactions().flatMap(row => {
        const change = changes.get(row.id);
        return change === undefined ? [row] : change === null ? [] : [change];
    }));
}

const replay = (rows: readonly UnifiedTransaction[], from: LedgerState = emptyLedgerState()): LedgerState =>
    rows.reduce((state, row) => applyTransaction(state, row), from);

/** The unit cost each asset last had in the journal: the bank gives none for what was sold since. */
function lastUnitCosts(rows: readonly UnifiedTransaction[], keyOf: (row: UnifiedTransaction) => string | undefined): Map<string, number> {
    const states = new Map<string, LedgerState>();
    const costs = new Map<string, number>();
    for (const row of sortChronologically([...rows])) {
        const key = keyOf(row);
        if (!key) continue;
        const state = applyTransaction(states.get(key) ?? emptyLedgerState(), row);
        states.set(key, state);
        if (state.quantity > quantityTolerance(state.quantity) && state.costBasis > 0) costs.set(key, state.costBasis / state.quantity);
    }
    return costs;
}

class MarketHistory {
    private readonly accountId: string;
    private readonly bank: ReadonlyMap<string, NormalizedHolding>;
    /** Currencies whose balance the bank gives, and that of the account: the only ones whose money can be followed. */
    private readonly currencies: ReadonlySet<string>;

    constructor(private readonly run: AccountRunContext, holdings: readonly NormalizedHolding[]) {
        this.accountId = run.accountId;
        this.bank = new Map(mergeHoldings([...holdings]).map(holding => [assetKeyOf(holding), holding]));
        this.currencies = new Set([
            db.getAccountById(run.accountId)?.defaultCurrency?.toUpperCase() || 'EUR',
            ...holdings.filter(holding => holding.instrumentType === 'cash').map(holding => holding.currency.toUpperCase()),
        ]);
    }

    private rows(): UnifiedTransaction[] {
        return db.getUnifiedTransactionsByAccount(this.accountId);
    }

    /** The rows this connection wrote, in this sync or before. */
    private ownRows(): UnifiedTransaction[] {
        const batchIds = connectionBatchIds(this.run.connection.id);
        return this.rows().filter(row => batchIds.has(row.batchId));
    }

    async record(read: MarketOperationsRead, window: OperationsWindow): Promise<MarketHistoryResult> {
        const before = this.rows();
        const cursor = this.run.connection.cursor[this.run.externalAccountId];
        const own = new Set(this.ownRows().map(row => row.id));
        const others = before.filter(row => !own.has(row.id));
        const isAlone = others.length === 0;
        const from = cursor?.operationsFrom ?? (isAlone
            ? window.since
            : later(window.since, shiftDay(others.reduce((last, row) => later(last, dayOf(row.transactionDate)), ''), 1)));
        const start = later(from, window.since);
        const liveStart = later(start, window.liveStart);
        const operations = (read.operations ?? []).filter(operation => operation.day >= start && operation.day <= today());
        // Rows are only removed when the bank's page is whole: an empty one is likelier than everything cancelled
        const isWhole = !read.warnings.includes('history_truncated') && operations.some(operation => operation.day >= liveStart);
        const isFirst = cursor?.operationsFrom === undefined && isAlone && operations.length > 0;

        const costs = isFirst ? lastUnitCosts(before, assetKeyReader()) : new Map<string, number>();
        const openingDay = isFirst ? shiftDay(operations.reduce((first, { day }) => (day < first ? day : first), operations[0].day), -1) : undefined;
        if (openingDay) rewrite(new Map(before.filter(row => isDifference(row) && dayOf(row.transactionDate) >= openingDay).map(row => [row.id, null])));

        const plan = this.plan(operations, liveStart, isWhole);
        const keyOf = assetKeyReader();
        const touched = new Map<string, string>();
        const touch = (row: UnifiedTransaction): void => {
            const key = keyOf(row);
            const day = dayOf(row.transactionDate);
            if (key && (touched.get(key) ?? '9') > day) touched.set(key, day);
        };
        plan.remove.forEach(touch);
        rewrite(new Map(plan.remove.map(row => [row.id, null])));
        this.forgetNotes(plan.remove);

        const added = await this.add(plan.add);
        const addedIds = new Set(plan.add.map(activity => activity.externalId));
        this.rows().filter(row => row.externalId && addedIds.has(row.externalId)).forEach(touch);
        const settled = await this.settle(operations, liveStart, isWhole);
        for (const { currency, day } of settled) if ((touched.get(currency) ?? '9') > day) touched.set(currency, day);

        const opened = openingDay ? await this.open(openingDay, costs) : false;
        const reduced = openingDay ? false : this.reduceDifferences(touched);

        return {
            imported: added.imported,
            skippedDuplicates: added.skipped,
            updated: plan.updated,
            removed: plan.remove.length - plan.updated,
            batchId: added.batchId,
            changed: plan.remove.length > 0 || added.imported > 0 || settled.length > 0 || opened || reduced,
            operationsFrom: from,
            lastActivityDate: operations.reduce<string | undefined>((last, { activity }) => (activity && (!last || activity.date > last) ? activity.date : last), cursor?.lastActivityDate),
            incomplete: operations.filter(operation => operation.incomplete).length,
        };
    }

    /** What to add, and the recorded rows the bank cancelled or changed (a changed one is removed, then added). */
    private plan(operations: readonly MarketOperation[], liveStart: string, isWhole: boolean): { add: NormalizedActivity[]; remove: UnifiedTransaction[]; updated: number } {
        const deleted = new Set(db.getCashflowTombstones().filter(item => item.accountId === this.accountId).map(item => item.externalId));
        const stored = this.ownRows().filter(row => row.externalId && !row.isSynthetic);
        const byId = new Map(stored.map(row => [row.externalId, row]));
        const read = operations.flatMap(({ activity }) => (activity && !deleted.has(activity.externalId) ? [activity] : []));
        const listed = new Set(read.map(activity => activity.externalId));
        const mayChange = (row: UnifiedTransaction): boolean => dayOf(row.transactionDate) >= liveStart && !isUsers(row);

        const changed = read.flatMap(activity => {
            const row = byId.get(activity.externalId);
            return row && mayChange(row) && !sameOperation(row, activity) ? [row] : [];
        });
        const changedIds = new Set(changed.map(row => row.externalId));
        return {
            add: read.filter(activity => !byId.has(activity.externalId) || changedIds.has(activity.externalId)),
            remove: [...changed, ...(isWhole ? stored.filter(row => mayChange(row) && !listed.has(row.externalId as string)) : [])],
            updated: changed.length,
        };
    }

    private forgetNotes(rows: readonly UnifiedTransaction[]): void {
        if (rows.length === 0) return;
        const gone = new Set(rows.map(row => row.id));
        db.saveCashflowAnnotations(db.getCashflowAnnotations().filter(annotation => !gone.has(annotation.transactionId)));
    }

    private async add(activities: NormalizedActivity[]): Promise<{ imported: number; skipped: number; batchId?: string }> {
        const { run, accountId } = this;
        const created: string[] = [];
        const staged = await stageActivities(activities, accountId, created);
        markAlreadyStored(staged, accountId);
        const importable = staged.filter(row => row.status === 'valid');
        const skipped = staged.filter(row => row.status === 'duplicate').length;
        if (importable.length === 0) {
            removeInstruments(created);
            return { imported: 0, skipped };
        }
        const fileHash = await computeFileHash(`${accountId}|${importable.map(row => row.parsed.externalId).join('|')}`);
        const result = await commitBatch(
            staged, accountId, 'history', run.fileName, fileHash, run.userId, undefined, ',',
            { sourceOrigin: 'API', batchMetadata: { sourceId: run.connection.sourceId, connectionId: run.connection.id } }
        );
        if (!result.success) {
            removeInstruments(created);
            throw new ConnectorError('unknown', result.error);
        }
        return { imported: result.transactionCount, skipped, batchId: result.batchId ?? undefined };
    }

    /**
     * The money the operations of a day moved beyond what their own rows do to the cash line (only money paid in or taken
     * out moves it): one row a day and currency. Returns what was written or removed.
     */
    private async settle(operations: readonly MarketOperation[], liveStart: string, isWhole: boolean): Promise<Array<{ currency: string; day: string }>> {
        const rows = this.rows();
        const moved = new Map<string, number>();
        for (const row of rows) {
            if (!row.externalId || row.isSynthetic || row.assetIsin || !this.currencies.has(row.assetSymbol?.toUpperCase() ?? '')) continue;
            moved.set(row.externalId, (moved.get(row.externalId) ?? 0) + quantityDelta(row));
        }
        const wanted = new Map<string, { day: string; currency: string; amount: number }>();
        for (const { externalId, day, currency, cash } of operations) {
            if (!this.currencies.has(currency)) continue;
            const id = `cash:${day}:${currency}`;
            const entry = wanted.get(id) ?? { day, currency, amount: 0 };
            entry.amount = cents(entry.amount + cash - (moved.get(externalId) ?? 0));
            wanted.set(id, entry);
        }

        const recorded = new Map(this.ownRows().filter(isSettlement).map(row => [row.externalId as string, row]));
        const changes = new Map<string, null>();
        const written: Array<{ currency: string; day: string }> = [];
        const missing: Array<{ id: string; day: string; currency: string; amount: number }> = [];
        for (const [id, entry] of wanted) {
            const row = recorded.get(id);
            const isSettled = Math.abs((row ? quantityDelta(row) : 0) - entry.amount) < CASH_BALANCE_TOLERANCE;
            if (isSettled || (row && entry.day < liveStart)) continue;
            if (row) changes.set(row.id, null);
            if (Math.abs(entry.amount) >= CASH_BALANCE_TOLERANCE) missing.push({ id, ...entry });
            written.push(entry);
        }
        if (isWhole) {
            for (const [id, row] of recorded) {
                const day = dayOf(row.transactionDate);
                if (wanted.has(id) || day < liveStart) continue;
                changes.set(row.id, null);
                written.push({ day, currency: row.assetSymbol?.toUpperCase() ?? '' });
            }
        }
        rewrite(changes);
        if (missing.length === 0) return written;

        const created: string[] = [];
        const batchId = batchName('settlement');
        const settlements: UnifiedTransaction[] = [];
        for (const { id, day, currency, amount } of missing) {
            const size = decimalText(Math.abs(amount));
            settlements.push(balanceRow(this.run, batchId, await resolveInstrument({ currency }, this.accountId, created), {
                id: `utx-${batchId}-${day}-${currency}`,
                externalId: id,
                transactionDate: `${day}T00:00:00.000Z`,
                rawType: 'Cash settlement',
                amountPrimary: size,
                quantity: size,
                originalCurrency: currency,
                metadata: { cashSettlement: true, reconciliationType: amount > 0 ? 'increase' : 'decrease', costDelta: amount },
            }));
        }
        await commitBalanceRows(this.run, settlements, batchId, created, `settlement|${this.accountId}|${missing.map(item => `${item.id}=${item.amount}`).join('|')}`);
        return written;
    }

    /** What the account held the day before the oldest operation. */
    private async open(day: string, costs: ReadonlyMap<string, number>): Promise<boolean> {
        const keyOf = assetKeyReader();
        const byAsset = new Map<string, UnifiedTransaction[]>();
        for (const row of sortChronologically(this.rows())) {
            const key = keyOf(row);
            if (key) byAsset.set(key, [...(byAsset.get(key) ?? []), row]);
        }
        const created: string[] = [];
        const batchId = batchName('opening');
        const openings: UnifiedTransaction[] = [];
        for (const key of new Set([...byAsset.keys(), ...this.bank.keys()])) {
            const rows = byAsset.get(key) ?? [];
            const isBefore = (row: UnifiedTransaction): boolean => dayOf(row.transactionDate) <= day;
            const before = replay(rows.filter(isBefore));
            const since = rows.filter(row => !isBefore(row));
            const fields = this.currencies.has(key) ? this.openingCash(key, before, since) : this.openingShares(key, before, since, costs.get(key));
            if (!fields) continue;
            const instrument = rows[0]?.instrumentId ? db.getInstruments().find(item => item.id === rows[0].instrumentId) : undefined;
            const holding = this.bank.get(key);
            const target = instrument ?? (holding ? await resolveInstrument(holding.instrumentType === 'cash' ? { currency: holding.currency } : holding, this.accountId, created) : undefined);
            if (!target) continue;
            openings.push(balanceRow(this.run, batchId, target, {
                id: `utx-${batchId}-${openings.length}`,
                transactionDate: `${day}T00:00:00.000Z`,
                rawType: 'Opening balance',
                ...fields,
            }));
        }
        if (openings.length === 0) return false;
        await commitBalanceRows(this.run, openings, batchId, created, `opening|${this.accountId}|${day}|${openings.map(row => `${row.instrumentId}=${row.quantity}`).join('|')}`);
        return true;
    }

    private openingCash(currency: string, before: LedgerState, since: readonly UnifiedTransaction[]): Pick<UnifiedTransaction, 'amountPrimary' | 'quantity' | 'metadata'> & Partial<UnifiedTransaction> | undefined {
        const moved = since.reduce((total, row) => total + quantityDelta(row), 0);
        const balance = Math.max(0, cents(Number(this.bank.get(currency)?.quantity ?? 0) - moved));
        if (Math.abs(balance - before.quantity) < CASH_BALANCE_TOLERANCE) return undefined;
        const amount = balance.toFixed(2);
        return { amountPrimary: amount, quantity: amount, originalCurrency: currency, metadata: { balanceStatement: true, openingBalance: true } };
    }

    private openingShares(key: string, before: LedgerState, since: readonly UnifiedTransaction[], lastCost: number | undefined): Pick<UnifiedTransaction, 'amountPrimary' | 'quantity' | 'metadata'> & Partial<UnifiedTransaction> | undefined {
        const holding = this.bank.get(key);
        let moved = 0;
        let lowest = 0;
        for (const row of since) {
            moved += quantityDelta(row);
            lowest = Math.min(lowest, moved);
        }
        // Enough shares for every sale, and what leads to the bank's number of them
        const held = Math.max(Number(holding?.quantity ?? 0) - moved, -lowest);
        const quantity = held > quantityTolerance(held + Math.abs(moved)) ? held : 0;
        const unitCost = quantity > 0 ? this.openingUnitCost(holding, quantity, quantity + moved, since, lastCost) : 0;
        const gained = quantity - before.quantity;
        const costDelta = quantity * unitCost - before.costBasis;
        const isSame = Math.abs(gained) <= quantityTolerance(quantity);
        if (isSame && Math.abs(costDelta) < CASH_BALANCE_TOLERANCE) return undefined;
        return {
            amountPrimary: decimalText(Math.abs(costDelta)),
            quantity: decimalText(isSame ? 0 : Math.abs(gained)),
            priceUnit: decimalText(unitCost),
            originalCurrency: holding?.currency ?? since[0]?.originalCurrency,
            metadata: { openingBalance: true, reconciliationType: isSame ? 'none' : gained > 0 ? 'increase' : 'decrease', costDelta },
        };
    }

    /**
     * The cost of one share held before the operations. Replaying them, the final cost is `fixed + slope × cost`: the one
     * that gives the bank's average cost today is worked out from there.
     */
    private openingUnitCost(holding: NormalizedHolding | undefined, quantity: number, finalQuantity: number, since: readonly UnifiedTransaction[], lastCost: number | undefined): number {
        const average = holding?.avgCost === undefined ? undefined : Number(holding.avgCost);
        const known = lastCost ?? average ?? 0;
        if (!average || !(average > 0) || since.some(row => row.originalCurrency && row.originalCurrency !== holding?.currency)) return known;
        const finalCost = (unitCost: number): number =>
            replay(since, { quantity, costBasis: quantity * unitCost, realizedPL: 0, lots: [{ quantity, unitCost, date: '' }] }).costBasis;
        const fixed = finalCost(0);
        const slope = finalCost(1) - fixed;
        const unitCost = slope > quantityTolerance(quantity) ? (average * finalQuantity - fixed) / slope : -1;
        return unitCost >= 0 ? unitCost : average;
    }

    /**
     * An operation often comes after the positions it changed: the difference written meanwhile gives way to it, latest
     * first, and only as far as the bank's quantity says.
     */
    private reduceDifferences(touched: ReadonlyMap<string, string>): boolean {
        const keyOf = assetKeyReader();
        const rows = this.rows();
        const differences = new Set(this.ownRows().filter(isDifference).map(row => row.id));
        const changes = new Map<string, UnifiedTransaction | null>();
        for (const [key, day] of touched) {
            const ofAsset = sortChronologically(rows.filter(row => keyOf(row) === key));
            const journal = replay(ofAsset).quantity;
            let excess = journal - Number(this.bank.get(key)?.quantity ?? 0);
            const tolerance = this.currencies.has(key) ? CASH_BALANCE_TOLERANCE : quantityTolerance(journal);
            for (const row of ofAsset.filter(item => differences.has(item.id) && dayOf(item.transactionDate) >= day).reverse()) {
                const delta = quantityDelta(row);
                if (Math.abs(excess) <= tolerance || Math.sign(delta) !== Math.sign(excess)) continue;
                const taken = Math.min(Math.abs(delta), Math.abs(excess));
                const left = Math.abs(delta) - taken;
                excess -= Math.sign(delta) * taken;
                const costDelta = Number(row.metadata?.costDelta ?? delta) * (left / Math.abs(delta));
                changes.set(row.id, left <= tolerance ? null : {
                    ...row,
                    quantity: decimalText(left),
                    amountPrimary: decimalText(Math.abs(costDelta)),
                    metadata: { ...row.metadata, costDelta },
                    updatedAt: new Date().toISOString(),
                });
            }
        }
        rewrite(changes);
        return changes.size > 0;
    }
}

/** Records the operations of one account in the journal; the bank's positions are reconciled next. */
export const recordMarketOperations = (
    run: AccountRunContext,
    read: MarketOperationsRead,
    window: OperationsWindow,
    holdings: readonly NormalizedHolding[],
): Promise<MarketHistoryResult> => new MarketHistory(run, holdings).record(read, window);

/**
 * The bank's positions, without its average cost where the operations already lead to the same one within a rounding:
 * theirs counts the fees, as the tax rules do, and a correction of a few cents after each purchase says nothing.
 */
export function withJournalCosts(accountId: string, holdings: readonly NormalizedHolding[]): NormalizedHolding[] {
    const keyOf = assetKeyReader();
    const journal = new Map<string, LedgerState>();
    for (const entry of buildLedger(db.getUnifiedTransactionsByAccount(accountId)).values()) {
        const key = keyOf(entry.lastTx);
        if (key) journal.set(key, entry.state);
    }
    return holdings.map(holding => {
        const state = journal.get(assetKeyOf(holding));
        const quantity = Number(holding.quantity);
        if (holding.instrumentType === 'cash' || holding.avgCost === undefined || !state || state.costBasis <= 0) return holding;
        const cost = quantity * Number(holding.avgCost);
        const isSame = Math.abs(state.quantity - quantity) <= quantityTolerance(quantity) && Math.abs(state.costBasis - cost) <= cost * SAME_COST_SHARE;
        return isSame ? { ...holding, avgCost: undefined } : holding;
    });
}
