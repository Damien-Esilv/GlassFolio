/**
 * The journal is decoded once, whoever reads it, and never says anything old (TGLA-448), on a real vault.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, BANK_OPERATIONS_KEY_PREFIX } from '../../../src/services/db';
import { loadDemoData } from '../../../src/services/demoData';
import { appStorage } from '../../../src/services/storage/appStorage';
import { derived } from '../../../src/services/storage/derived';
import { vaultService } from '../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../src/services/security/authService';
import type { UnifiedTransaction } from '../../../src/types/types.backend';

const PASSWORD = 'Journal-Test-Key-2026!#xx';
const JOURNAL = 'glassfolio_unified_transactions';

const row = (id: string, over: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id, ownerId: 'u', accountId: 'acc-broker', instrumentId: 'i-aapl', batchId: 'b', rowHash: id, sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true,
    sourceMode: 'history', transactionDate: '2026-03-02', type: 'BUY', rawType: 'buy', label: id, rawLabel: id, amountPrimary: '-100', assetSymbol: 'AAPL', quantity: '1',
    createdAt: '2026-03-02T00:00:00.000Z', updatedAt: '2026-03-02T00:00:00.000Z', version: 1, ...over,
});
const ids = (): string[] => db.getUnifiedTransactions().map(({ id }) => id).sort();
const saved = async (): Promise<void> => { await appStorage.getEncrypted()?.flush(); };

describe('reads of the journal', () => {
    beforeEach(async () => {
        localStorage.clear();
        await vaultService.resetVault();
        await new LocalAuthProvider().signUp('journal@example.test', PASSWORD, 'Journal');
        db.saveAccounts([{ id: 'acc-bank', ownerId: 'u', instituteId: 'inst', name: 'Current', type: 'checking', defaultCurrency: 'EUR', isActive: true } as never]);
    });

    it('gives everyone the same rows as long as nothing is written', () => {
        db.saveUnifiedTransactions([row('a'), row('b')]);

        const rows = db.getUnifiedTransactions();
        db.saveAlerts([]);
        expect(db.getUnifiedTransactions()).toBe(rows);
    });

    it('shows a row as soon as it is saved, whichever record holds it', () => {
        db.saveUnifiedTransactions([row('a')]);
        expect(ids()).toEqual(['a']);

        const bank = row('bank', { accountId: 'acc-bank', type: 'WITHDRAW', assetSymbol: 'EUR' });
        db.saveUnifiedTransactions([row('a'), bank]);
        expect(ids()).toEqual(['a', 'bank']);
        db.saveUnifiedTransactions([row('a'), bank, row('coin', { metadata: { chain: 'bitcoin' } })]);
        expect(ids()).toEqual(['a', 'bank', 'coin']);

        appStorage.removeItem(`${BANK_OPERATIONS_KEY_PREFIX}2026`);
        expect(ids()).toEqual(['a', 'coin']);
    });

    it('shows what another tab wrote', async () => {
        db.saveUnifiedTransactions([row('theirs')]);
        await saved();
        const written = localStorage.getItem(JOURNAL);
        db.saveUnifiedTransactions([row('mine')]);
        await saved();
        expect(ids()).toEqual(['mine']);

        const seen = new Promise<void>(resolve => { appStorage.subscribeExternalData(() => resolve()); });
        localStorage.setItem(JOURNAL, written ?? '');
        window.dispatchEvent(new StorageEvent('storage', { key: JOURNAL, newValue: written, storageArea: localStorage }));
        await seen;
        expect(ids()).toEqual(['theirs']);
    });

    it('stays as it was when something else is saved for the first time', () => {
        db.saveUnifiedTransactions([row('mine')]);
        const before = db.getUnifiedTransactions();
        db.saveCashflowTombstones([{ id: 'gone', ownerId: 'me', accountId: 'acc', deletedAt: '2026-01-01' }]);
        expect(db.getUnifiedTransactions()).toBe(before);
    });

    it('shows nothing while the vault is locked', async () => {
        db.saveUnifiedTransactions([row('mine')]);
        expect(ids()).toEqual(['mine']);
        await vaultService.lock();
        expect(ids()).toEqual([]);
        await vaultService.unlock(PASSWORD);
        expect(ids()).toEqual(['mine']);
    });

    it('drops what was in memory when the vault is locked, and when one is opened', async () => {
        // The theme is not in the vault: this result would still be right, and yet it goes
        const work = vi.fn(() => appStorage.getItem('theme') ?? 'light');
        const theme = derived(work);
        theme();
        theme();
        expect(work).toHaveBeenCalledTimes(1);

        await vaultService.lock();
        theme();
        expect(work).toHaveBeenCalledTimes(2);
        await vaultService.unlock(PASSWORD);
        theme();
        expect(work).toHaveBeenCalledTimes(3);
    });

    it('shows the demo once it is there', async () => {
        await vaultService.resetVault();
        expect(db.getUnifiedTransactions()).toEqual([]);

        await loadDemoData();
        const demo = db.getUnifiedTransactions();
        expect(demo.length).toBeGreaterThan(0);
        expect(db.getUnifiedTransactions()).toBe(demo);
    });
});
