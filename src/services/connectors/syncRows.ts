/**
 * Rows a sync writes in the journal (TGLA-221): operations through the same path as a file import, balances in a batch of
 * their own.
 */
import { ENGINE_VERSION } from '../../types/types.backend';
import type { Instrument } from '../../types';
import type { ImportBatch, UnifiedTransaction } from '../../types/types.backend';
import type { NormalizedActivity } from '../../types/connections';
import { computeFileHash, computeRowHash, getExistingExternalIds, getExistingRowHashCounts, transactionManager } from '../core/transactionManager';
import { withBankHints } from '../cashflow/bankHints';
import { db } from '../db';
import { flagDuplicates, type StagedTransaction } from '../import/importManager';
import { removeInstruments } from '../import/instrumentDrafts';
import { rawLabelOf } from './cashHistory';
import { isValidActivity, resolveInstrument, type AccountRunContext } from './syncShared';
import { ConnectorError } from './types';

/**
 * Activities as staged import rows. Bank operations of a checking or savings account (`cash`) are hashed like the
 * same statement imported from a file (no symbol), stay out of the tax engine and keep the bank's hints.
 */
export async function stageActivities(
    activities: NormalizedActivity[],
    accountId: string,
    created: string[],
    cash = false
): Promise<StagedTransaction[]> {
    const now = Date.now();
    const staged: StagedTransaction[] = [];
    for (const [index, activity] of activities.entries()) {
        const valid = isValidActivity(activity, now);
        const instrument = valid ? await resolveInstrument(activity, accountId, created) : undefined;
        const hashSymbol = cash ? '' : activity.symbol || activity.isin || activity.currency;
        staged.push({
            id: `sync-${index}`,
            rowIndex: index,
            originalRow: {},
            originalRowArray: [],
            parsed: {
                transactionDate: activity.date,
                type: activity.type,
                subType: activity.subType,
                rawType: activity.rawType,
                label: activity.label,
                rawLabel: rawLabelOf(activity),
                amountPrimary: activity.amount,
                assetSymbol: instrument?.marketIdentifier.symbol ?? (hashSymbol || activity.currency),
                assetIsin: activity.isin,
                priceUnit: activity.price,
                quantity: activity.quantity,
                feeAmount: activity.fee,
                feeAsset: activity.feeAsset,
                taxAmount: activity.tax,
                originalCurrency: activity.currency,
                fxRate: activity.fxRate,
                externalId: activity.externalId,
                instrumentId: instrument?.id,
                ...(cash ? { isFiscal: false, metadata: withBankHints(undefined, activity.bankHints ?? {}) } : {}),
                // Nothing was bought or sold: the shares held are worth and cost the same, in another number
                ...(activity.adjusts ? { isFiscal: false, metadata: { reconciliationType: activity.adjusts, costDelta: 0 } } : {}),
            },
            rowHash: await computeRowHash(activity.date, activity.amount, hashSymbol, activity.type, activity.fee),
            status: valid ? 'valid' : 'error',
            errors: [],
            resolution: valid ? 'import' : 'skip',
        });
    }
    return staged;
}

/**
 * Marks activities already in the journal: by provider id first, then by row-hash occurrences. An
 * operation the user deleted (TGLA-270) is remembered by its provider id and stays skipped.
 */
export function markAlreadyStored(staged: StagedTransaction[], accountId: string): void {
    const knownIds = getExistingExternalIds(accountId);
    for (const tombstone of db.getCashflowTombstones()) {
        if (tombstone.accountId === accountId && tombstone.externalId) knownIds.add(tombstone.externalId);
    }
    const remaining: StagedTransaction[] = [];
    for (const row of staged) {
        if (row.status === 'error') continue;
        if (row.parsed.externalId && knownIds.has(row.parsed.externalId)) {
            row.status = 'duplicate';
            row.resolution = 'skip';
        } else {
            remaining.push(row);
        }
    }
    flagDuplicates(remaining, getExistingRowHashCounts(accountId));
}

/** A row that brings an asset of the account to a balance, never counted for tax. `fields` says which, and on what day. */
export function balanceRow(
    run: AccountRunContext,
    batchId: string,
    instrument: Instrument,
    fields: Pick<UnifiedTransaction, 'id' | 'transactionDate' | 'rawType' | 'amountPrimary' | 'quantity' | 'metadata'> & Partial<UnifiedTransaction>,
): UnifiedTransaction {
    const now = new Date().toISOString();
    return {
        ownerId: run.userId,
        batchId,
        accountId: run.accountId,
        instrumentId: instrument.id,
        rowHash: '',
        sourceOrigin: 'API',
        isSynthetic: true,
        isFiscal: false,
        sourceMode: 'snapshot',
        type: 'BALANCE_ADJUSTMENT',
        label: fields.rawType,
        rawLabel: fields.rawType,
        assetSymbol: instrument.marketIdentifier.symbol,
        assetIsin: instrument.marketIdentifier.isin,
        priceUnit: '1',
        createdAt: now,
        updatedAt: now,
        version: 1,
        ...fields,
    };
}

/** Writes balance rows (an opening, a difference) in one batch of the connection: undone with it, removed with its history. */
export async function commitBalanceRows(run: AccountRunContext, rowsToAdd: UnifiedTransaction[], batchId: string, created: string[], seed: string): Promise<void> {
    const { accountId, connection } = run;
    const now = new Date().toISOString();
    const batch: ImportBatch = {
        id: batchId,
        ownerId: run.userId,
        accountId,
        importMode: 'snapshot',
        fileName: run.fileName,
        fileHash: await computeFileHash(seed),
        transactionCount: rowsToAdd.length,
        skippedCount: 0,
        importedAt: now,
        importedBy: run.userId,
        status: 'completed',
        engineVersion: ENGINE_VERSION,
        metadata: { sourceId: connection.sourceId, connectionId: connection.id },
    };
    try {
        transactionManager.begin();
        transactionManager.addTransactions(rowsToAdd);
        transactionManager.addBatch(batch);
        const result = transactionManager.commit();
        if (!result.success) throw new ConnectorError('unknown', result.error);
    } catch (error) {
        if (transactionManager.isBusy()) transactionManager.rollback();
        removeInstruments(created);
        throw error instanceof ConnectorError ? error : new ConnectorError('unknown', 'Balance rows failed');
    }
}
