/**
 * How far back the history of an account goes, and where it has gaps (Epic E55 — TGLA-368): the operations recorded
 * (snapshot adjustments left out), the span of the provider's dated statements, and the assets the operations do not
 * explain. A gap makes a cost price, so a taxable gain, unreliable. Several wallets may share an account: each has its own.
 */
import { db } from '../db';
import { connectionService } from './connectionService';
import { holdingStatements } from './holdingStatements';
import type { SafeConnection } from '../../types/connections';
import type { UnifiedTransaction } from '../../types/types.backend';

export interface AccountCoverage {
    accountId: string;
    /** Operations recorded in the account, snapshot adjustments left out */
    operations: number;
    firstDay?: string;
    lastDay?: string;
    statementsFrom?: string;
    statementsTo?: string;
    /**
     * Assets of the last statement of each connection the operations do not explain: known only from a statement (no buy recorded), or
     * whose quantity differs from what the operations add up to
     */
    gaps: string[];
}

/** What a wallet read itself, before it was removed and added back included. */
function isReadBy(wallet: SafeConnection, connected: ReadonlySet<string>): (row: UnifiedTransaction) => boolean {
    const readers = new Map(db.getImportBatches().map(batch => [batch.id, batch.metadata?.connectionId]));
    const chains = new Set(Object.values(wallet.cursor).flatMap(cursor => Object.keys(cursor.chains ?? {})));
    return row => {
        const reader = readers.get(row.batchId);
        return reader === wallet.id || (reader !== undefined && !connected.has(reader) && chains.has(String(row.metadata?.chain)));
    };
}

/** The history of an account or, given a wallet recorded in it, the part that wallet read. */
export function accountCoverage(accountId: string, wallet?: SafeConnection): AccountCoverage {
    const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
    const connected = new Set(connectionService.exportMetadata().map(connection => connection.id));
    const all = db.getUnifiedTransactionsByAccount(accountId);
    const rows = all.filter(row => !row.isSynthetic && row.sourceMode !== 'snapshot');
    // Held before the operations a bank gives (TGLA-360): explained once the bank's average cost says what it was bought for
    const openings = all.filter(row => row.metadata?.openingBalance === true && Number(row.metadata.costDelta) > 0);
    const days = (wallet ? rows.filter(isReadBy(wallet, connected)) : rows).map(row => row.transactionDate.slice(0, 10)).sort();
    const recorded = new Set<string>();
    for (const row of [...rows, ...openings]) {
        const instrument = row.instrumentId ? instruments.get(row.instrumentId) : undefined;
        for (const key of [instrument?.marketIdentifier.isin, instrument?.marketIdentifier.symbol, row.assetIsin, row.assetSymbol]) {
            if (key) recorded.add(key.toUpperCase());
        }
    }
    const isAsked = (statement: { connectionId: string }): boolean => !wallet || statement.connectionId === wallet.id;
    const statements = holdingStatements.of(accountId).filter(isAsked);
    const latest = holdingStatements.latest(accountId).filter(isAsked);
    // The differences noted for a connection since removed no longer hold once another one reads the account
    const current = latest.filter(statement => connected.has(statement.connectionId));
    const gaps = new Set<string>((current.length > 0 ? current : latest).flatMap(statement => statement.drift.map(item => item.asset.toUpperCase())));
    for (const line of latest.flatMap(statement => statement.lines)) {
        const known = recorded.has(line.asset) || (line.symbol !== undefined && recorded.has(line.symbol.toUpperCase()));
        if (!known) gaps.add(line.asset);
    }
    const lastStatementDays = latest.map(statement => statement.to).sort();
    return {
        accountId,
        operations: days.length,
        ...(days.length > 0 ? { firstDay: days[0], lastDay: days[days.length - 1] } : {}),
        ...(statements.length > 0 ? { statementsFrom: statements[0].from, statementsTo: lastStatementDays[lastStatementDays.length - 1] } : {}),
        gaps: [...gaps].sort(),
    };
}
