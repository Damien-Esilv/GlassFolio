/**
 * Rows read on a blockchain (TGLA-359) on a real vault: a wallet may bring thousands of them, so they have compact records
 * of their own, few of them, and new rows only rewrite the last one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});

import { db, CHAIN_OPERATIONS_KEY_PREFIX, CHAIN_OPERATIONS_PER_RECORD } from '../../../../src/services/db';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { VAULT_MAX_RECORD_BYTES } from '../../../../src/services/storage/vaultQuota';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const hash = (index: number): string => `0x${index.toString(16).padStart(64, 'a')}`;
/** One row every 10 minutes from 2022 on, as a sync writes it */
const chainRow = (index: number): UnifiedTransaction => {
    const date = new Date(Date.parse('2022-01-01T00:00:00.000Z') + index * 600_000).toISOString();
    return {
        id: `0000${index}`.padStart(36, 'f'), ownerId: 'user-0123456789', accountId: 'acc-wallet-0123456789', instrumentId: 'instr-crypto-0123456789',
        batchId: 'batch-sync-0123456789-abcdef', externalId: `ethereum:${hash(index)}:USDC:in`, rowHash: '',
        sourceOrigin: 'API', isSynthetic: false, isFiscal: true, sourceMode: 'history',
        transactionDate: date, type: 'SWAP', rawType: 'swap', label: 'USD Coin', rawLabel: 'swapExactTokensForTokens',
        amountPrimary: '0', assetSymbol: 'USDC', quantity: '1234.567891',
        metadata: { chain: 'ethereum', txHash: hash(index), swapId: `ethereum:${hash(index)}`, assumedUnitCost: 0.92345678 },
        createdAt: '2026-12-22T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z', version: 1,
    };
};
const rowsOf = (count: number): UnifiedTransaction[] => Array.from({ length: count }, (_, index) => chainRow(index));
const fileRow: UnifiedTransaction = { ...chainRow(0), id: 'file', externalId: undefined, sourceOrigin: 'FILE', type: 'BUY', metadata: undefined };
const record = (index: number): string => `${CHAIN_OPERATIONS_KEY_PREFIX}${index}`;

beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('wallet@example.test', 'Wallet-Test-Key-2026!#xx', 'Wallet');
    db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'Ledger', type: 'wallet' } as never]);
    db.saveAccounts([{ id: 'acc-wallet-0123456789', ownerId: 'u', instituteId: 'inst', name: 'Cold', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never]);
});

describe('journal of the rows read on a blockchain', () => {
    it('keeps them out of the main record, oldest first, and reads them back whole', () => {
        const rows = rowsOf(CHAIN_OPERATIONS_PER_RECORD + 5);
        db.saveUnifiedTransactions([fileRow, ...[...rows].reverse()]);

        expect((JSON.parse(appStorage.getItem('glassfolio_unified_transactions') as string) as UnifiedTransaction[]).map(row => row.id)).toEqual(['file']);
        expect(db.getChainOperationKeys()).toEqual([record(1), record(2)]);
        const read = db.getUnifiedTransactions().filter(row => row.id !== 'file');
        expect(read).toHaveLength(rows.length);
        expect(read[0]).toEqual(rows[0]);
        expect(read.at(-1)).toEqual(rows.at(-1));
    });

    it('rewrites only the last record when recent rows arrive, and removes the records no longer needed', () => {
        const rows = rowsOf(CHAIN_OPERATIONS_PER_RECORD + 5);
        db.saveUnifiedTransactions(rows);
        const written = vi.spyOn(appStorage, 'setItem');
        db.saveUnifiedTransactions([chainRow(CHAIN_OPERATIONS_PER_RECORD + 5), ...rows]);
        expect(written.mock.calls.map(call => call[0])).toEqual([record(2)]);
        written.mockRestore();

        db.saveUnifiedTransactions(rows.slice(0, 10));
        expect(db.getChainOperationKeys()).toEqual([record(1)]);
        db.saveUnifiedTransactions([fileRow]);
        expect(db.getChainOperationKeys()).toEqual([]);
    });

    it('a full record stays far below the size limit of a vault record', () => {
        db.saveUnifiedTransactions(rowsOf(CHAIN_OPERATIONS_PER_RECORD));
        // Encryption adds about 40 %
        expect((appStorage.getItem(record(1)) as string).length * 1.4).toBeLessThan(VAULT_MAX_RECORD_BYTES / 2);
    });

    it('is exported with the journal and cleared with it', () => {
        db.saveUnifiedTransactions(rowsOf(3));
        expect(db.exportAll({ persistedOnly: true }).unifiedTransactions).toHaveLength(3);
        db.resetAccountDataToZero();
        expect(db.getChainOperationKeys()).toEqual([]);
        expect(db.getUnifiedTransactions()).toEqual([]);
    });
});
