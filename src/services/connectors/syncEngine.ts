/**
 * Sync engine (TGLA-221).
 *
 * Runs in the unlocked tab only: it reads the connection's credentials from the vault, asks the
 * source adapter for normalized activities or holdings, and commits them through the same paths
 * as a file import (dedup, instruments, atomic batch, rollback from the import history).
 *
 * - `history` mode: activities become journal rows (sourceOrigin 'API'). Rows already stored are
 *   skipped by provider id first, then by row hash, so a re-sync never duplicates anything.
 * - `holdings` mode: the provider's holdings are reconciled as a snapshot, and nothing is
 *   committed when they match the journal.
 * - A wallet in `history` mode (TGLA-359) has its own path, `walletSync.ts`: its operations and its balance together.
 * - Checking and savings accounts of a bank read with its operations (`cashHistory`, TGLA-254): the operations
 *   become journal rows (kept for good, the last 45 days matched again at every sync), then the balance is
 *   reconciled like a snapshot.
 * - Securities accounts and PEA of the same banks (TGLA-360): `marketHistory.ts` records their operations, then the
 *   positions are reconciled as in `holdings` mode.
 */
import { VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import type { UnifiedTransaction } from '../../types/types.backend';
import type {
    ChainCursor,
    ConnectionCursor,
    ConnectionErrorCode,
    ConnectionStatus,
    ExternalAccount,
    NormalizedActivity,
    NormalizedHolding,
    SafeConnection,
    SyncAccountReport,
    SyncReport,
} from '../../types/connections';
import { computeFileHash, computeRowHash } from '../core/transactionManager';
import { decimalText } from '../../utils/decimal';
import { db } from '../db';
import { commitBatch, rollbackBatches } from '../import/importManager';
import { accountService, instituteService } from '../instituteService';
import { removeInstruments } from '../import/instrumentDrafts';
import {
    calculateReconciliation,
    commitSnapshotImport,
    getExistingPositions,
    type ExistingPosition,
    type SnapshotPosition,
} from '../import/snapshotService';
import { buildLedger, overdraftRule, quantityDelta } from '../portfolio/positionLedger';
import { userRepository } from '../repositories';
import { portfolioService } from '../portfolioService';
import { withBankHints } from '../cashflow/bankHints';
import {
    CASH_BALANCE_TOLERANCE,
    dayOf,
    operationsKind,
    operationsWindow,
    planCashOperations,
    rawLabelOf,
    shiftDay,
    toUpcoming,
    type OperationsWindow,
} from './cashHistory';
import { holdingStatements } from './holdingStatements';
import { connectionService } from './connectionService';
import { recordMarketOperations, withJournalCosts } from './marketHistory';
import { sourceRegistry } from './sourceRegistry';
import { balanceRow, commitBalanceRows, markAlreadyStored, stageActivities } from './syncRows';
import {
    ADJUSTMENT_TYPES,
    assetKeyOf,
    assetKeyReader,
    computeDrift,
    connectionBatchIds,
    fallbackAverageCost,
    heldByOthers,
    isValidActivity,
    journalQuantities,
    mergeHoldings,
    recordStatement,
    resolveInstrument,
    today,
    waitForIdleImport,
    type AccountRunContext,
} from './syncShared';
import { ConnectorError, type AdapterContext, type CashOperationsRead } from './types';
import { syncWallet } from './walletSync';

export { computeDrift, mergeHoldings, setListingResolver, type ListingResolver } from './syncShared';

/** What a sync run is asked for beyond the usual. */
export interface SyncOptions {
    /**
     * Read the whole history again. Checking and savings accounts: 12 months, or from the start date, right after the
     * user connected or reconnected the bank, the one moment its website gives the deep history. Wallet: from its first
     * transaction, when the user asks for it.
     */
    deepHistory?: boolean;
}

const NEXT_PART_MS = 60 * 1000;
const FAILED_PART_MS = 30 * 60 * 1000;

const chainsOf = (cursor: Readonly<Record<string, ConnectionCursor>> = {}): ChainCursor[] =>
    Object.values(cursor).flatMap(account => Object.values(account.chains ?? {}));

/** Whether the history of a wallet has parts left to read. */
export const isStillReading = (cursor?: Readonly<Record<string, ConnectionCursor>>): boolean => chainsOf(cursor).some(chain => chain.pending);

/** How many rows of the journal a sync wrote, changed or removed. */
export const journalChanges = (report: SyncReport): number =>
    report.accounts.reduce((total, account) => total + account.imported + (account.updated ?? 0) + (account.removed ?? 0), 0);

/** Whether a sync touched the journal at all: the screens are then to be read again. */
export const changedJournal = (report: SyncReport): boolean => journalChanges(report) > 0;

const statusForError = (code: ConnectionErrorCode): ConnectionStatus => {
    if (code === 'auth_failed') return 'auth_failed';
    if (code === 'rate_limited') return 'rate_limited';
    if (code === 'account_missing') return 'needs_mapping';
    if (code === 'reauth_required') return 'reauth_required';
    return 'error';
};

/**
 * Days of a brokerage history read again at each sync (TGLA-368): a provider books some operations late with an
 * earlier date (a dividend, a corporate action). What was already recorded is recognised and skipped.
 */
export const HISTORY_LIVE_DAYS = 10;

async function syncHistory(run: AccountRunContext): Promise<{ report: SyncAccountReport; lastDate?: string }> {
    const { adapter, ctx, connection, externalAccountId, accountId } = run;
    // The first read goes as far back as the provider allows (or the connection's start date); later ones read the
    // last days again (HISTORY_LIVE_DAYS)
    const lastRead = connection.cursor[externalAccountId]?.lastActivityDate;
    const since = lastRead ? shiftDay(dayOf(lastRead), -HISTORY_LIVE_DAYS) : connection.historyStartDate;
    const fetched = adapter.fetchActivities ? await adapter.fetchActivities(ctx, externalAccountId, since) : [];
    const start = connection.historyStartDate ? Date.parse(connection.historyStartDate) : Number.NEGATIVE_INFINITY;
    const activities = fetched.filter(activity => Date.parse(activity.date) >= start);
    const lastDate = activities.reduce<string | undefined>(
        (latest, activity) => (!latest || activity.date > latest ? activity.date : latest),
        undefined
    );

    const created: string[] = [];
    const staged = await stageActivities(activities, accountId, created);
    markAlreadyStored(staged, accountId);
    const importable = staged.filter(row => row.status === 'valid');
    const report: SyncAccountReport = {
        externalAccountId,
        accountId,
        imported: 0,
        skippedDuplicates: staged.filter(row => row.status === 'duplicate').length,
        drift: [],
    };

    if (importable.length > 0) {
        const fileHash = await computeFileHash(importable.map(row => row.parsed.externalId).join('|'));
        const result = await commitBatch(
            staged, accountId, 'history', run.fileName, fileHash, run.userId, undefined, ',',
            { sourceOrigin: 'API', batchMetadata: { sourceId: connection.sourceId, connectionId: connection.id } }
        );
        if (!result.success) {
            removeInstruments(created);
            throw new ConnectorError('unknown', result.error);
        }
        report.imported = result.transactionCount;
        report.batchId = result.batchId ?? undefined;
    } else {
        removeInstruments(created);
    }

    if (adapter.capabilities.holdings) {
        try {
            const holdings = await adapter.fetchHoldings(ctx, externalAccountId);
            report.drift = computeDrift(holdings, accountId, heldByOthers(run, db.getUnifiedTransactionsByAccount(accountId), assetKeyReader()));
            recordStatement(run, holdings, report.drift);
        } catch {
            // The drift check is advisory: a failure there must not fail a committed sync.
        }
    }
    return { report, lastDate };
}

async function syncHoldings(run: AccountRunContext, fetched: NormalizedHolding[]): Promise<SyncAccountReport> {
    const report = await applyHoldings(run, fetched);
    recordStatement(run, mergeHoldings(fetched), report.drift);
    return report;
}

const positionKey = (position: ExistingPosition): string => (position.assetIsin || position.assetSymbol || position.assetKey).toUpperCase().trim();

async function applyHoldings(run: AccountRunContext, fetched: NormalizedHolding[]): Promise<SyncAccountReport> {
    const { connection, externalAccountId, accountId } = run;
    const report: SyncAccountReport = { externalAccountId, accountId, imported: 0, skippedDuplicates: 0, drift: [] };
    // An empty answer is never taken as "sell everything": a transient provider glitch must not close positions.
    // A confirmed zero balance closes the position; a zero for an asset never held is ignored.
    const journal = journalQuantities(accountId);
    // An overdrawn balance is reconciled by the operations sync of the account, never as a snapshot line
    const holdings = mergeHoldings(fetched).filter(holding => !(holding.instrumentType === 'cash' && Number(holding.quantity) < 0)
        && (Number(holding.quantity) > 0 || journal.has(assetKeyOf(holding))));
    if (fetched.length === 0 || holdings.length === 0) return report;
    // A balance within half a cent of the bank's is the bank's: sums of many operations drift by a hair
    const sameCash = holdings.every(holding => holding.instrumentType === 'cash'
        && Math.abs(Number(holding.quantity) - (journal.get(assetKeyOf(holding)) ?? 0)) < CASH_BALANCE_TOLERANCE);
    if (sameCash) return report;
    // A cost without a source is proposed in the account currency, when that is a real currency (not "BTC")
    const defaultCurrency = db.getAccountById(accountId)?.defaultCurrency;
    const accountCurrency = defaultCurrency && (VALID_FIAT_CURRENCIES as readonly string[]).includes(defaultCurrency)
        ? defaultCurrency
        : undefined;

    // Instruments first, with what the source knows (network, contract, CoinGecko id): the snapshot then finds them
    const created: string[] = [];
    for (const holding of holdings) {
        await resolveInstrument(holding.avgCost ? holding : { ...holding, currency: accountCurrency ?? holding.currency }, accountId, created);
    }

    const existing = await getExistingPositions(accountId);
    // Assets of the account that this source does not manage (another wallet, a CSV import) are never closed, and what
    // the other connections of the account hold of the same assets is added to what this one says
    const isManaged = (position: ExistingPosition): boolean => run.adapter.ownsAsset?.(position.assetSymbol, position.assetIsin) ?? true;
    const keepAssets = existing.filter(position => !isManaged(position))
        .map(position => ({ assetSymbol: position.assetSymbol, assetIsin: position.assetIsin }));
    const elsewhere = heldByOthers(run, db.getUnifiedTransactionsByAccount(accountId), assetKeyReader());
    const recorded = new Map(existing.map(position => [positionKey(position), position]));
    const positions: SnapshotPosition[] = holdings.map(holding => {
        const others = elsewhere.get(assetKeyOf(holding)) ?? 0;
        // No cost from the source: the one recorded stays. Two sources of one position would replace each other's
        const average = recorded.get(assetKeyOf(holding))?.avgPrice;
        const known = average !== undefined && Number(average) > 0 ? average : undefined;
        return {
            assetSymbol: holding.symbol,
            assetIsin: holding.isin,
            assetName: holding.name,
            quantity: others > 0 ? decimalText(Number(holding.quantity) + others) : holding.quantity,
            avgPrice: (others > 0 ? known ?? holding.avgCost : holding.avgCost ?? known)
                ?? fallbackAverageCost({ ...holding, currency: accountCurrency ?? holding.currency }, accountId),
            displayName: holding.name || holding.symbol || holding.isin || holding.currency,
            assetKey: holding.isin || holding.symbol || 'UNKNOWN',
        };
    });
    const listed = new Set(holdings.map(assetKeyOf));
    for (const position of existing) {
        const others = elsewhere.get(positionKey(position)) ?? 0;
        if (!isManaged(position) || listed.has(positionKey(position)) || others <= 0) continue;
        positions.push({ ...position, displayName: position.assetSymbol || position.assetIsin || position.assetKey, quantity: decimalText(others) });
    }
    const preview = await calculateReconciliation(positions, existing, { closeMissing: true, keepAssets });
    const changed = preview.stats.newAssets > 0 || preview.diffs.some(diff => diff.syntheticType !== 'NONE');
    if (!changed) {
        removeInstruments(created);
        return report;
    }

    const result = await commitSnapshotImport({
        mode: 'replace',
        positions,
        accountId,
        userId: run.userId,
        closeMissing: true,
        keepAssets,
        rawContent: JSON.stringify(holdings),
        fileName: run.fileName,
        totalRows: holdings.length,
        batchMetadata: { sourceId: connection.sourceId, connectionId: connection.id },
    });
    if (!result.success) {
        removeInstruments(created);
        throw new ConnectorError('unknown', result.error);
    }
    report.imported = result.transactionCount;
    report.batchId = result.batchId ?? undefined;
    return report;
}

/** A stored bank operation brought up to what the bank says now, keeping its id (its category and note follow). */
async function refreshedRow(row: UnifiedTransaction, activity: NormalizedActivity, now: string): Promise<UnifiedTransaction> {
    return {
        ...row,
        transactionDate: activity.date,
        type: activity.type,
        subType: activity.subType,
        rawType: activity.rawType,
        label: activity.label,
        rawLabel: rawLabelOf(activity),
        amountPrimary: activity.amount,
        quantity: activity.quantity ?? row.quantity,
        externalId: activity.externalId,
        rowHash: await computeRowHash(activity.date, activity.amount, '', activity.type, activity.fee),
        metadata: withBankHints(row.metadata, activity.bankHints ?? {}),
        updatedAt: now,
        version: (row.version ?? 1) + 1,
    };
}

/** Replaces the coming operations of an account with the bank's list. */
function saveUpcoming(run: AccountRunContext, read: CashOperationsRead, readAt: string): void {
    const others = db.getCashflowUpcoming().filter(item => item.accountId !== run.accountId);
    db.saveCashflowUpcoming([...others, ...toUpcoming(read.upcoming, {
        accountId: run.accountId, connectionId: run.connection.id, ownerId: run.userId, readAt,
    })]);
}

/**
 * First full read of an account's operations: its balance until now came from the balance syncs (synthetic
 * adjustments). Those are removed, and an opening balance is written the day before the oldest operation: the bank's
 * balance minus what the operations since add up to, so they lead to it with no jump in the curve (below zero for an
 * account overdrawn then).
 */
async function settleOpeningBalance(run: AccountRunContext, bankBalance: number, currency: string): Promise<boolean> {
    const { accountId, connection } = run;
    const batchIds = connectionBatchIds(connection.id);
    const rows = db.getUnifiedTransactionsByAccount(accountId);
    const operations = rows.filter(row => !ADJUSTMENT_TYPES.has(row.type) && row.metadata?.openingBalance !== true);
    if (operations.length === 0 || !Number.isFinite(bankBalance)) return false;
    const oldest = operations.reduce((min, row) => (row.transactionDate < min ? row.transactionDate : min), operations[0].transactionDate);
    const openingDay = shiftDay(dayOf(oldest), -1);

    const stale = new Set(rows
        .filter(row => ADJUSTMENT_TYPES.has(row.type) && row.isSynthetic && row.batchId && batchIds.has(row.batchId)
            && dayOf(row.transactionDate) >= openingDay)
        .map(row => row.id));
    if (stale.size > 0) db.saveUnifiedTransactions(db.getUnifiedTransactions().filter(row => !stale.has(row.id)));

    const created: string[] = [];
    const instrument = await resolveInstrument({ currency }, accountId, created);
    const batchId = `batch-opening-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const statementDate = `${openingDay}T00:00:00.000Z`;
    const symbol = currency.toUpperCase();
    const moved = db.getUnifiedTransactionsByAccount(accountId)
        .filter(row => row.instrumentId === instrument.id || row.assetSymbol?.toUpperCase() === symbol)
        .reduce((total, row) => total + quantityDelta(row), 0);
    const amount = (Math.round((bankBalance - moved) * 100) / 100).toFixed(2);
    const statement = balanceRow(run, batchId, instrument, {
        id: `utx-opening-${accountId}-statement`,
        transactionDate: statementDate,
        rawType: 'Opening balance',
        label: `${amount} ${currency}`,
        amountPrimary: amount,
        quantity: amount,
        rowHash: await computeRowHash(statementDate, amount, currency, 'BALANCE_ADJUSTMENT', '0'),
        metadata: { balanceStatement: true, openingBalance: true },
    });
    await commitBalanceRows(run, [statement], batchId, created, `opening|${accountId}|${openingDay}|${amount}`);
    return true;
}

/**
 * Brings the journal balance of an account read with its operations to the bank's, overdraft included: what the
 * operations do not explain (a fee booked late, a pending payment the bank counts) becomes an adjustment, never
 * counted in the cash flow.
 */
async function reconcileCashBalance(run: AccountRunContext, bankBalance: number, currency: string): Promise<number> {
    if (!Number.isFinite(bankBalance)) return 0;
    const created: string[] = [];
    const instrument = await resolveInstrument({ currency }, run.accountId, created);
    const symbol = currency.toUpperCase();
    const ledger = buildLedger(db.getUnifiedTransactionsByAccount(run.accountId), { allowsOverdraft: overdraftRule(db.getAccounts()) });
    let journal = 0;
    for (const entry of ledger.values()) {
        const tx = entry.lastTx;
        if (tx.instrumentId === instrument.id || (!tx.assetIsin && tx.assetSymbol?.toUpperCase() === symbol)) journal += entry.state.quantity;
    }
    const diff = Math.round((bankBalance - journal) * 100) / 100;
    if (Math.abs(diff) < CASH_BALANCE_TOLERANCE) {
        removeInstruments(created);
        return 0;
    }
    const now = new Date().toISOString();
    const amount = Math.abs(diff).toFixed(2);
    const batchId = `batch-balance-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await commitBalanceRows(run, [balanceRow(run, batchId, instrument, {
        id: `utx-balance-${run.accountId}-${Date.now()}`,
        rowHash: await computeRowHash(now, diff.toFixed(2), currency, 'BALANCE_ADJUSTMENT', '0'),
        transactionDate: now,
        rawType: 'Balance reconciliation',
        amountPrimary: amount,
        quantity: amount,
        metadata: { reconciliationType: diff > 0 ? 'increase' : 'decrease', costDelta: diff },
    })], batchId, created, `balance|${run.accountId}|${now}|${diff}`);
    return 1;
}

/**
 * One checking or savings account read with its operations (TGLA-254): the bank's operations are matched with the
 * journal (new ones added, the live window updated and cleaned), the coming ones kept apart, then the balance is
 * reconciled. A bank refusing the operations only costs them: the balance still syncs.
 */
async function syncCashAccount(run: AccountRunContext, window: OperationsWindow): Promise<{ report: SyncAccountReport; cursor?: ConnectionCursor }> {
    const { adapter, ctx, connection, externalAccountId, accountId } = run;
    if (!adapter.fetchCashOperations) throw new ConnectorError('unknown', 'No operations reader');
    const read = await adapter.fetchCashOperations(ctx, externalAccountId);
    const holdings = await adapter.fetchHoldings(ctx, externalAccountId);
    const readAt = new Date().toISOString();
    if (!read.warnings.includes('coming_failed')) saveUpcoming(run, read, readAt);
    const warnings = read.warnings.length > 0 ? read.warnings : undefined;

    if (read.operations === null) {
        const report = await syncHoldings(run, holdings);
        return { report: { ...report, upcoming: read.upcoming.length, historyWarnings: warnings } };
    }

    const nowMs = Date.now();
    const operations = read.operations.filter(activity => dayOf(activity.date) >= window.since && isValidActivity(activity, nowMs));
    const batchIds = connectionBatchIds(connection.id);
    const existing = db.getUnifiedTransactionsByAccount(accountId).filter(row => row.externalId && row.batchId
        && batchIds.has(row.batchId) && !ADJUSTMENT_TYPES.has(row.type) && row.metadata?.openingBalance !== true);
    const tombstones = db.getCashflowTombstones().filter(tombstone => tombstone.accountId === accountId);
    const deletedIds = new Set(tombstones.map(tombstone => tombstone.externalId).filter((id): id is string => Boolean(id)));
    const deletedHashes = new Set(tombstones.map(tombstone => tombstone.rowHash).filter((hash): hash is string => Boolean(hash)));
    const plan = planCashOperations({
        read: operations, existing, liveStart: window.liveStart, deletedIds, complete: !read.warnings.includes('history_truncated'),
    });

    let changed = false;
    if (plan.update.length > 0 || plan.remove.length > 0) {
        const updates = new Map<string, UnifiedTransaction>();
        for (const { row, activity } of plan.update) updates.set(row.id, await refreshedRow(row, activity, readAt));
        const removed = new Set(plan.remove.map(row => row.id));
        db.saveUnifiedTransactions(db.getUnifiedTransactions().filter(row => !removed.has(row.id)).map(row => updates.get(row.id) ?? row));
        if (removed.size > 0) db.saveCashflowAnnotations(db.getCashflowAnnotations().filter(annotation => !removed.has(annotation.transactionId)));
        changed = true;
    }

    const created: string[] = [];
    const staged = await stageActivities(plan.add, accountId, created, true);
    for (const row of staged) {
        // Deleted by the user before it had an id of its own (a file import): never back
        if (row.status !== 'error' && deletedHashes.has(row.rowHash)) {
            row.status = 'duplicate';
            row.resolution = 'skip';
        }
    }
    markAlreadyStored(staged, accountId);
    const importable = staged.filter(row => row.status === 'valid');
    const report: SyncAccountReport = {
        externalAccountId,
        accountId,
        imported: 0,
        skippedDuplicates: staged.filter(row => row.status === 'duplicate').length,
        drift: [],
        updated: plan.update.length,
        removed: plan.remove.length,
        upcoming: read.upcoming.length,
        historyWarnings: warnings,
    };
    if (importable.length > 0) {
        const fileHash = await computeFileHash(`${accountId}|${importable.map(row => row.parsed.externalId).join('|')}`);
        const result = await commitBatch(
            staged, accountId, 'history', run.fileName, fileHash, run.userId, undefined, ',',
            { sourceOrigin: 'API', batchMetadata: { sourceId: connection.sourceId, connectionId: connection.id } }
        );
        if (!result.success) {
            removeInstruments(created);
            throw new ConnectorError('unknown', result.error);
        }
        report.imported = result.transactionCount;
        report.batchId = result.batchId ?? undefined;
        changed = false; // the commit recalculated the positions
    } else {
        removeInstruments(created);
    }

    const cashLine = holdings.find(holding => holding.instrumentType === 'cash');
    const firstRead = !connection.cursor[externalAccountId]?.operationsFrom;
    if (firstRead && cashLine && await settleOpeningBalance(run, Number(cashLine.quantity), cashLine.currency)) changed = true;
    const adjusted = cashLine ? await reconcileCashBalance(run, Number(cashLine.quantity), cashLine.currency) : 0;
    if (changed || adjusted > 0) await portfolioService.recalculatePositions();
    report.imported += adjusted;

    const previous = connection.cursor[externalAccountId];
    const lastDate = operations.reduce<string | undefined>((latest, activity) => (!latest || activity.date > latest ? activity.date : latest), previous?.lastActivityDate);
    const from = previous?.operationsFrom && previous.operationsFrom < window.since ? previous.operationsFrom : window.since;
    return { report, cursor: { ...previous, lastActivityDate: lastDate, operationsFrom: window.deep ? from : previous?.operationsFrom ?? from, operationsTo: today() } };
}

/**
 * One securities account or PEA read with its operations (TGLA-360): they are recorded first, then the bank's positions
 * settle what they do not explain. A bank refusing the operations only costs them: the positions still sync.
 */
async function syncMarketAccount(run: AccountRunContext, window: OperationsWindow): Promise<{ report: SyncAccountReport; cursor?: ConnectionCursor }> {
    const { adapter, ctx, connection, externalAccountId, accountId } = run;
    if (!adapter.fetchMarketOperations) throw new ConnectorError('unknown', 'No operations reader');
    const read = await adapter.fetchMarketOperations(ctx, externalAccountId);
    const holdings = await adapter.fetchHoldings(ctx, externalAccountId);
    const previous = connection.cursor[externalAccountId];
    if (read.operations === null) {
        const report = await syncHoldings(run, holdings);
        return {
            report: read.warnings.length > 0 ? { ...report, historyWarnings: read.warnings } : report,
            // Refused this time: asked again next time. Never given (or an older bank module): not asked for a year at every sync
            cursor: read.warnings.includes('history_failed') ? undefined : { ...previous, noHistory: true },
        };
    }

    const history = await recordMarketOperations(run, read, window, holdings);
    const report = await syncHoldings(run, withJournalCosts(accountId, holdings));
    if (history.changed && report.imported === 0) await portfolioService.recalculatePositions();
    const warnings = [...read.warnings, ...(history.incomplete > 0 ? ['trades_without_quantity'] : [])];
    return {
        report: {
            ...report,
            imported: report.imported + history.imported,
            skippedDuplicates: history.skippedDuplicates,
            updated: history.updated,
            removed: history.removed,
            batchId: history.batchId ?? report.batchId,
            ...(warnings.length > 0 ? { historyWarnings: warnings } : {}),
        },
        cursor: { ...previous, noHistory: undefined, operationsFrom: history.operationsFrom, operationsTo: today(), lastActivityDate: history.lastActivityDate },
    };
}

async function runSyncNow(connectionId: string, options: SyncOptions = {}): Promise<SyncReport> {
    const startedAt = new Date().toISOString();
    const connection = await connectionService.getConnection(connectionId);
    const finish = async (status: ConnectionStatus, accounts: SyncAccountReport[], errorCode?: ConnectionErrorCode,
        cursor?: SafeConnection['cursor']): Promise<SyncReport> => {
        const finishedAt = new Date().toISOString();
        await connectionService.recordSyncOutcome(connectionId, { status, errorCode, syncedAt: finishedAt, cursor });
        return { connectionId, status, errorCode, startedAt, finishedAt, accounts };
    };
    if (!connection) {
        return { connectionId, status: 'error', errorCode: 'unknown', startedAt, finishedAt: startedAt, accounts: [] };
    }
    // A fictitious demo source is never sent to a provider: a sync of it changes nothing
    if (connection.publicParams.demo) return finish('ok', []);
    const adapter = sourceRegistry.get(connection.sourceId);
    if (!adapter) return finish('error', [], 'unknown');
    if (!(await waitForIdleImport())) return finish('error', [], 'busy');

    // Accounts read with their operations: one window each, one bank read for them all
    const windows = new Map<string, OperationsWindow>();
    if (connection.cashHistory === true && adapter.capabilities.cashHistory === true) {
        const mappedTimes = new Map<string, number>();
        for (const accountId of Object.values(connection.accountMap)) mappedTimes.set(accountId, (mappedTimes.get(accountId) ?? 0) + 1);
        const now = Date.now();
        for (const [externalAccountId, accountId] of Object.entries(connection.accountMap)) {
            const account = db.getAccountById(accountId);
            // Two bank accounts recorded in one GlassFolio account keep the summed balances (their operations would mix)
            if (!account || (mappedTimes.get(accountId) ?? 0) > 1) continue;
            const kind = operationsKind(account);
            if (!kind || !(kind === 'cash' ? adapter.fetchCashOperations : adapter.fetchMarketOperations)) continue;
            const place = connection.cursor[externalAccountId];
            windows.set(externalAccountId, operationsWindow({
                now,
                historyStartDate: connection.historyStartDate,
                operationsFrom: place?.operationsFrom ?? (place?.noHistory ? today() : undefined),
                readTo: place?.operationsTo ?? place?.lastActivityDate,
                deep: options.deepHistory,
            }));
        }
    }
    const ctx: AdapterContext = {
        connectionId,
        credentials: await connectionService.getCredentials(connectionId),
        publicParams: connection.publicParams,
        operationsSince: [...windows.values()].map(window => window.since).sort()[0],
        historyFrom: connection.historyStartDate?.slice(0, 10) || undefined,
    };
    const userId = (await userRepository.getUser())?.id || 'default-user';
    const fileName = `sync:${connection.sourceId}:${startedAt.slice(0, 10)}`;
    const cursor = { ...connection.cursor };
    const accounts: SyncAccountReport[] = [];
    let missingAccount = false;

    try {
        const holdingsByAccount = new Map<string, { externalIds: string[]; holdings: NormalizedHolding[] }>();
        for (const [externalAccountId, accountId] of Object.entries(connection.accountMap)) {
            if (!db.getAccountById(accountId)) {
                missingAccount = true;
                continue;
            }
            const window = windows.get(externalAccountId);
            if (window) {
                const run: AccountRunContext = { adapter, ctx, connection, externalAccountId, accountId, userId, fileName };
                const isCash = operationsKind(db.getAccountById(accountId) ?? {}) === 'cash';
                const result = await (isCash ? syncCashAccount : syncMarketAccount)(run, window);
                accounts.push(result.report);
                if (result.cursor) cursor[externalAccountId] = result.cursor;
            } else if (connection.mode === 'history' && adapter.fetchWallet) {
                const from = options.deepHistory ? { ...connection, cursor: {} } : connection;
                const result = await syncWallet({ adapter, ctx, connection: from, externalAccountId, accountId, userId, fileName });
                accounts.push(result.report);
                cursor[externalAccountId] = result.cursor;
            } else if (connection.mode === 'history' && adapter.capabilities.history) {
                const run: AccountRunContext = { adapter, ctx, connection, externalAccountId, accountId, userId, fileName };
                const { report, lastDate } = await syncHistory(run);
                accounts.push(report);
                // The days read again never move the cursor back
                const previous = cursor[externalAccountId]?.lastActivityDate;
                if (lastDate) cursor[externalAccountId] = { ...cursor[externalAccountId], lastActivityDate: previous && previous > lastDate ? previous : lastDate };
            } else {
                const group = holdingsByAccount.get(accountId) ?? { externalIds: [], holdings: [] };
                group.externalIds.push(externalAccountId);
                group.holdings.push(...await adapter.fetchHoldings(ctx, externalAccountId));
                holdingsByAccount.set(accountId, group);
            }
        }
        for (const [accountId, group] of holdingsByAccount) {
            const run: AccountRunContext = {
                adapter, ctx, connection, externalAccountId: group.externalIds.join(','), accountId, userId, fileName,
            };
            accounts.push(await syncHoldings(run, group.holdings));
        }
    } catch (error) {
        const code = error instanceof ConnectorError ? error.code : 'network';
        return finish(statusForError(code), accounts, code, cursor);
    } finally {
        adapter.endRun?.(connectionId);
    }

    if (missingAccount || Object.keys(connection.accountMap).length === 0) {
        return finish('needs_mapping', accounts, 'account_missing', cursor);
    }
    return finish('ok', accounts, undefined, cursor);
}

let queue: Promise<unknown> = Promise.resolve();

export const syncEngine = {
    /** Runs one connection's sync. Calls are serialized: two syncs never commit at the same time. */
    runSync(connectionId: string, options: SyncOptions = {}): Promise<SyncReport> {
        const run = queue.then(() => runSyncNow(connectionId, options));
        queue = run.catch(() => undefined);
        return run;
    },

    /**
     * Removes a connection with what it brought: the journal rows of every sync (rolled back like an import), then
     * the accounts it fed that are left empty and no other connection feeds, and their institute once it has no
     * account left. An account that still holds other rows (a file import, a manual entry) is kept.
     *
     * `keepHistory` (offered for every source since TGLA-368, banks first with TGLA-254): only the connection goes; its
     * accounts, everything it recorded and its dated statements stay, as if imported, and stay editable.
     */
    async removeConnection(connectionId: string, options: { keepHistory?: boolean } = {}): Promise<{ transactions: number; accounts: number }> {
        const connection = await connectionService.getConnection(connectionId);
        if (!connection) return { transactions: 0, accounts: 0 };
        // What the bank announced as coming is only true while it is synced
        db.saveCashflowUpcoming(db.getCashflowUpcoming().filter(item => item.connectionId !== connectionId));
        if (options.keepHistory) {
            await connectionService.deleteConnection(connectionId);
            return { transactions: 0, accounts: 0 };
        }
        const batchIds = db.getImportBatches()
            .filter(batch => batch.metadata?.connectionId === connectionId && batch.status !== 'rolled_back')
            .map(batch => batch.id);
        const rolledBack = await rollbackBatches(batchIds);
        if (!rolledBack.success) throw new ConnectorError('unknown', rolledBack.error ?? 'Rollback failed');
        await connectionService.deleteConnection(connectionId);
        holdingStatements.forgetConnection(connectionId);

        const stillUsed = new Set(db.getUnifiedTransactions().map(transaction => transaction.accountId));
        const fedByOthers = new Set((await connectionService.listConnections()).flatMap(other => Object.values(other.accountMap)));
        const institutes = new Set<string>();
        let accounts = 0;
        for (const accountId of new Set(Object.values(connection.accountMap))) {
            if (stillUsed.has(accountId) || fedByOthers.has(accountId)) continue;
            const account = db.getAccounts().find(item => item.id === accountId);
            if (account && await accountService.deleteAccount(accountId)) {
                accounts += 1;
                institutes.add(account.instituteId);
            }
        }
        for (const instituteId of institutes) {
            if (!db.getAccounts().some(account => account.instituteId === instituteId)) await instituteService.deleteInstitute(instituteId);
        }
        return { transactions: rolledBack.deleted, accounts };
    },

    /** Accounts the provider lists with the stored credentials (to change where each one is recorded). */
    async listExternalAccounts(connectionId: string): Promise<ExternalAccount[]> {
        const connection = await connectionService.getConnection(connectionId);
        const adapter = connection ? sourceRegistry.get(connection.sourceId) : undefined;
        if (!connection || !adapter) throw new ConnectorError('unknown', 'Unknown connection');
        return adapter.listExternalAccounts({
            connectionId,
            credentials: await connectionService.getCredentials(connectionId),
            publicParams: connection.publicParams,
        });
    },

    /**
     * Whether a connection is due for an automatic sync. A long wallet history is read a part at a time, one part right
     * after the other; a network that did not answer is asked again half an hour later.
     */
    isDue(connection: Pick<SafeConnection, 'lastSyncAt' | 'syncIntervalHours' | 'lastStatus' | 'lastErrorCode'> & Partial<Pick<SafeConnection, 'cursor'>>, now: number = Date.now()): boolean {
        // Only the user can fix these: retrying on a timer would hammer the provider (or a bank) for nothing
        if (connection.lastStatus === 'auth_failed' || connection.lastStatus === 'needs_mapping' || connection.lastStatus === 'reauth_required') return false;
        if (!connection.lastSyncAt) return true;
        const last = Date.parse(connection.lastSyncAt);
        const interval = connection.syncIntervalHours * 60 * 60 * 1000;
        const goesOn = isStillReading(connection.cursor);
        const unfinished = (goesOn || chainsOf(connection.cursor).some(chain => chain.failed)) && connection.lastErrorCode !== 'storage_full';
        const wait = unfinished ? Math.min(interval, goesOn && connection.lastStatus === 'ok' ? NEXT_PART_MS : FAILED_PART_MS) : interval;
        return Number.isNaN(last) || now - last >= wait;
    },
};
