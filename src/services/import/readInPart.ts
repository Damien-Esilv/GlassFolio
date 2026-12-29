/**
 * Files of crypto exchanges read by an earlier version of the import (Epic E55 — TGLA-360): the coin on the other side of
 * an exchange, a fee paid in coins or an interest were left out. They are not added behind the user's back, since a
 * position read from the exchange may already count them: the history of imports says to read the file again.
 */
import { VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import type { ImportBatch, UnifiedTransaction } from '../../types/types.backend';
import { db, delay } from '../db';
import { quantityDelta } from '../portfolio/positionLedger';
import { isStablecoinPair } from './assetPairNormalizer';
import { MANUAL_ENTRY_FILE_NAME } from './manualEntryService';

/** First version of the import that keeps everything a line moves */
const COMPLETE_SINCE = [3, 1];

const isOlder = (version: string): boolean => {
    const [major, minor] = version.split('.').map(Number);
    return major < COMPLETE_SINCE[0] || (major === COMPLETE_SINCE[0] && minor < COMPLETE_SINCE[1]);
};

const isFile = (batch: ImportBatch): boolean =>
    batch.importMode === 'history' && batch.status === 'completed' && !batch.metadata?.sourceId && batch.fileName !== MANUAL_ENTRY_FILE_NAME;

/** Whether the line a row was read from moved more than the row says. */
function leavesOut(row: UnifiedTransaction, isCoin: (instrumentId: string) => boolean): boolean {
    if (!isCoin(row.instrumentId)) return false;
    if (row.type === 'SWAP') return !row.metadata?.swapId;
    if (row.type === 'INCOME') return parseFloat(row.quantity ?? '') > 0 && quantityDelta(row) === 0;
    const feeInCoins = Boolean(row.feeAsset) && parseFloat(row.feeAmount ?? '') > 0 && !(VALID_FIAT_CURRENCIES as readonly string[]).includes(row.feeAsset as string);
    return feeInCoins || row.metadata?.costBasisUnknown === true || Object.values(row.metadata ?? {}).some(value => typeof value === 'string' && isStablecoinPair(value));
}

/** The batches whose file would give more if it was imported again. */
export async function getBatchesReadInPart(): Promise<Set<string>> {
    await delay(50);
    const older = new Set(db.getImportBatches().filter(batch => isFile(batch) && isOlder(batch.engineVersion)).map(batch => batch.id));
    if (older.size === 0) return older;
    const coins = new Set(db.getInstruments().filter(instrument => instrument.type === 'crypto').map(instrument => instrument.id));
    return new Set(db.getUnifiedTransactions().filter(row => older.has(row.batchId) && leavesOut(row, id => coins.has(id))).map(row => row.batchId));
}
