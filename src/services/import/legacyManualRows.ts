/**
 * Rows typed by hand before E35 (TGLA-268) all pointed at a batch id, `batch-manual`, that had no batch record:
 * they never showed in the import history and could not be undone. Each one gets its own batch here, once.
 */

import type { ImportBatch, UnifiedTransaction } from '../../types/types.backend';
import { ENGINE_VERSION } from '../../types/types.backend';
import { db } from '../db';

/** Batch id shared by the manual rows of older versions. */
export const LEGACY_MANUAL_BATCH_ID = 'batch-manual';
/** File name shown for these batches (same as a manual entry). */
const LEGACY_FILE_NAME = 'manual-entry';

/** Gives every legacy manual row its own batch. Returns how many rows were attached (0 when nothing to do). */
export function attachLegacyManualRows(): number {
    const transactions = db.getUnifiedTransactions();
    const legacy = transactions.filter(tx => tx.batchId === LEGACY_MANUAL_BATCH_ID);
    if (legacy.length === 0) return 0;

    const batchIdOf = (tx: UnifiedTransaction): string => `batch-manual-${tx.id}`;
    const batches: ImportBatch[] = legacy.map(tx => ({
        id: batchIdOf(tx),
        ownerId: tx.ownerId,
        accountId: tx.accountId,
        importMode: 'history',
        fileName: LEGACY_FILE_NAME,
        fileHash: `manual-${tx.id}`,
        transactionCount: 1,
        skippedCount: 0,
        importedAt: tx.createdAt,
        importedBy: tx.ownerId,
        status: 'completed',
        engineVersion: ENGINE_VERSION,
    }));

    const legacyIds = new Set(legacy.map(tx => tx.id));
    db.saveUnifiedTransactions(transactions.map(tx => (legacyIds.has(tx.id) ? { ...tx, batchId: batchIdOf(tx) } : tx)));
    const existing = db.getImportBatches().filter(batch => batch.id !== LEGACY_MANUAL_BATCH_ID);
    db.saveImportBatches([...existing, ...batches]);
    return legacy.length;
}
