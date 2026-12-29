/**
 * How full the vault is (TGLA-256, TGLA-359). Writing never fails on its own: an open vault keeps the value in memory
 * and saves it a moment later, so a vault without room is only noticed once the data is already in use. Whoever is about
 * to write a lot (the history of a wallet) asks first.
 */
import { getDeploymentMode } from '../../config/deployment';
import { appStorage } from './appStorage';
import { isSensitiveKey } from './storageKeys';
import { BROWSER_COPY_MAX_BYTES, utf8ByteLength, VAULT_MAX_RECORD_BYTES, VAULT_MAX_RECORDS, VAULT_MAX_TOTAL_BYTES } from './vaultQuota';

/** Encrypted records are about 40 % larger than their content. */
const ENCRYPTION_OVERHEAD = 1.4;

/** What is about to be written, in records of its own. */
export interface VaultAddition {
    bytes: number;
    records: number;
}

/**
 * How full the vault is or would be, 0–1 (over 1: no room): the largest record against the limit of a record, and online
 * the whole vault and the number of its records against the limits of the account.
 */
export function vaultUsage(added: VaultAddition = { bytes: 0, records: 0 }): number {
    let total = added.bytes * ENCRYPTION_OVERHEAD;
    let largest = 0;
    let records = added.records;
    for (const key of appStorage.keys()) {
        if (!isSensitiveKey(key)) continue;
        const value = appStorage.getItem(key);
        if (!value) continue;
        const size = utf8ByteLength(value) * ENCRYPTION_OVERHEAD;
        total += size;
        largest = Math.max(largest, size);
        records += 1;
    }
    const recordRatio = largest / VAULT_MAX_RECORD_BYTES;
    if (getDeploymentMode() !== 'cloud') return recordRatio;
    return Math.max(recordRatio, total / Math.min(VAULT_MAX_TOTAL_BYTES, BROWSER_COPY_MAX_BYTES), records / VAULT_MAX_RECORDS);
}
