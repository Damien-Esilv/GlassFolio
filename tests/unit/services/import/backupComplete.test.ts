/**
 * A backup holds everything the user entered and restoring it brings everything back (TGLA-399): loans, cash flow
 * decisions and tax records used to be left out, or wiped without being put back.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { buildRGPDArchiveFiles, generateBackupData } from '../../../../src/services/exportService';
import { mergeBackupData, restoreBackupReset, validateBackupContent } from '../../../../src/services/import/backupRestoreService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { vaultService } from '../../../../src/services/security/vaultService';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { BACKUP_RECORD_KEYS, KEYS_LEFT_OUT_OF_BACKUPS } from '../../../../src/services/storage/backupRecords';

const stamp = '2026-01-01T00:00:00.000Z';
const loan = { id: 'loan-1', name: 'Home loan', kind: 'amortizing', currency: 'EUR', principal: 100_000, annualRate: 0.03, startDate: '2024-01-01', durationMonths: 240, share: 1, createdAt: stamp, updatedAt: stamp };
const lists = {
    Categories: { id: 'cat-1', ownerId: 'u', name: 'Pets', kind: 'expense', createdAt: stamp, updatedAt: stamp },
    Rules: { id: 'rule-1', ownerId: 'u', pattern: 'VETO', categoryId: 'cat-1', createdAt: stamp },
    Annotations: { id: 'note-1', ownerId: 'u', transactionId: 'tx', categoryId: 'cat-1', createdAt: stamp, updatedAt: stamp },
    Tombstones: { id: 'gone-1', ownerId: 'u', accountId: 'a', rowHash: 'h', deletedAt: stamp },
    Upcoming: { id: 'up-1', ownerId: 'u', accountId: 'a', connectionId: 'c', externalId: 'e', date: stamp, amount: '-10' },
    Recurring: { id: 'rec-1', ownerId: 'u', key: 'NETFLIX', status: 'ignored', updatedAt: stamp },
    Budgets: { id: 'bud-1', ownerId: 'u', categoryId: 'cat-1', monthlyLimit: 80, createdAt: stamp, updatedAt: stamp },
} as const;
const LISTS = Object.keys(lists) as Array<keyof typeof lists>;
const household = { version: 1, members: [{ id: 'partner', relation: 'partner', name: 'Sam' }], years: { 'FR:2025': { status: 'married' } } };
const salary = { version: 1, actualExpenses: {}, legacyMigrated: true, lines: [{ id: 's1', jurisdiction: 'FR', taxYear: '2025', kind: 'salary', amount: 24_000 }] };

const store = db as unknown as Record<string, (value?: unknown) => unknown>;
const stored = (key: string): unknown => JSON.parse(appStorage.getItem(key) ?? 'null');
const backup = (): Record<string, unknown[]> => validateBackupContent(JSON.stringify(generateBackupData())).payload?.data as Record<string, unknown[]>;

beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('backup@example.test', 'Backup-Test-Key-2026!#xx', 'Backup');
    db.saveLiabilities([loan] as never);
    for (const list of LISTS) store[`saveCashflow${list}`]([lists[list]]);
    db.saveCashflowSettings({ ...db.getCashflowSettings(), monthStartDay: 25 });
    appStorage.setItem('glassfolio_household', JSON.stringify(household));
    appStorage.setItem('glassfolio_earned_income', JSON.stringify(salary));
});

describe('a backup', () => {
    it('restored on an empty account, brings back loans, cash flow and tax records', async () => {
        const data = backup();
        db.resetAccountDataToZero();
        for (const key of BACKUP_RECORD_KEYS) appStorage.removeItem(key);
        await restoreBackupReset(data as never);
        expect(db.getLiabilities()).toEqual([loan]);
        for (const list of LISTS) expect(store[`getCashflow${list}`](), list).toEqual([lists[list]]);
        expect(db.getCashflowSettings().monthStartDay).toBe(25);
        expect(stored('glassfolio_household')).toEqual(household);
        expect(stored('glassfolio_earned_income')).toEqual(salary);
    });

    it('replaces the tax records of the account, unless it is too old to have any', async () => {
        const data = backup();
        appStorage.setItem('glassfolio_windfalls', JSON.stringify({ version: 1, items: [] }));
        const { savedRecords: _records, ...old } = data;
        await restoreBackupReset(old as never);
        expect(stored('glassfolio_household')).toEqual(household);
        expect(appStorage.getItem('glassfolio_windfalls')).not.toBeNull();
        await restoreBackupReset(data as never);
        expect(appStorage.getItem('glassfolio_windfalls')).toBeNull();
    });

    it('merged, adds what is missing and never changes what is there', async () => {
        const data = backup();
        db.saveLiabilities([{ ...loan, name: 'Renamed' }, { ...loan, id: 'loan-2' }] as never);
        db.saveCashflowBudgets([]);
        appStorage.setItem('glassfolio_household', JSON.stringify({ ...household, years: { 'FR:2026': { status: 'single' } } }));
        appStorage.setItem('glassfolio_earned_income', JSON.stringify({ ...salary, lines: [{ ...salary.lines[0], amount: 25_000 }, { ...salary.lines[0], id: 's2' }] }));
        const { importedCount } = await mergeBackupData(data as never);
        expect(db.getLiabilities().map(({ id, name }) => [id, name])).toEqual([['loan-1', 'Renamed'], ['loan-2', 'Home loan']]);
        expect(db.getCashflowBudgets()).toEqual([lists.Budgets]);
        expect(stored('glassfolio_household')).toEqual({ ...household, years: { 'FR:2026': { status: 'single' }, 'FR:2025': { status: 'married' } } });
        expect((stored('glassfolio_earned_income') as typeof salary).lines.map(({ id, amount }) => [id, amount])).toEqual([['s1', 25_000], ['s2', 24_000]]);
        expect(importedCount).toBe(2);
    });

    it('merged, never gives one category two budgets, nor one operation two notes', async () => {
        const data = backup();
        db.saveCashflowBudgets([{ ...lists.Budgets, id: 'mine', monthlyLimit: 60 }] as never);
        db.saveCashflowAnnotations([{ ...lists.Annotations, id: 'mine', note: 'mine' }] as never);
        db.saveCashflowRecurring([{ ...lists.Recurring, id: 'mine', status: 'confirmed' }] as never);
        await mergeBackupData(data as never);
        expect(db.getCashflowBudgets().map(({ id }) => id)).toEqual(['mine']);
        expect(db.getCashflowAnnotations().map(({ id }) => id)).toEqual(['mine']);
        expect(db.getCashflowRecurring().map(({ id }) => id)).toEqual(['mine']);
    });

    it('cannot write a key it has no business with', async () => {
        const before = appStorage.getItem('glassfolio_security_secrets');
        const planted = { savedRecords: [{ key: 'glassfolio_security_secrets', value: { a: 1 } }, { key: 'glassfolio_connections', value: {} }, { key: 'glassfolio_household', value: 'text' }] };
        await mergeBackupData(planted as never);
        await restoreBackupReset({ ...planted, transactions: [{ id: 'x' }] } as never);
        expect(appStorage.getItem('glassfolio_security_secrets')).toBe(before);
        expect(appStorage.getItem('glassfolio_connections')).toBeNull();
        expect(appStorage.getItem('glassfolio_household')).toBeNull();
    });

    it('is as complete in the archive of personal data', async () => {
        const files = await buildRGPDArchiveFiles();
        const json = Object.entries(files).find(([name]) => name.startsWith('data/glassfolio-backup-'))?.[1] ?? '{}';
        const { savedRecords } = (JSON.parse(json) as { data: { savedRecords: Array<{ key: string }> } }).data;
        expect(savedRecords.map(({ key }) => key)).toEqual(expect.arrayContaining(['glassfolio_household', 'glassfolio_earned_income']));
        expect(files['data/csv/savedRecords.csv']).toContain('Sam');
    });

    it('covers every key the app stores: a new one has to say whether it belongs', () => {
        const sources: string[] = [];
        const walk = (folder: string): void => readdirSync(folder).forEach(name => {
            const path = join(folder, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (/\.tsx?$/.test(name)) sources.push(readFileSync(path, 'utf8'));
        });
        walk(join(process.cwd(), 'src'));
        const used = new Set(sources.flatMap(text => [...text.matchAll(/['"`](glassfolio_[a-z0-9_]+)['"`]/g)].map(match => match[1])));
        const exported = /exportAll\([\s\S]*?\n {4}}\n/.exec(readFileSync(join(process.cwd(), 'src/services/db.ts'), 'utf8'))?.[0] ?? '';
        const keys = /const STORAGE_KEYS = \{([\s\S]*?)\n\};/.exec(readFileSync(join(process.cwd(), 'src/services/db.ts'), 'utf8'))?.[1] ?? '';
        const listed = [...keys.matchAll(/(\w+): '(glassfolio_\w+)'/g)].filter(([, name]) => exported.includes(`STORAGE_KEYS.${name}`)).map(([, , key]) => key);
        const direct = [...exported.matchAll(/'(glassfolio_\w+)'/g)].map(match => match[1]);
        // The journal cut in several records comes back whole in `unifiedTransactions`
        const journal = exported.includes('this.readSplitJournal()') ? ['glassfolio_bank_operations_', 'glassfolio_chain_operations_'] : [];
        const known = new Set<string>([...journal, ...listed, ...direct, ...BACKUP_RECORD_KEYS, ...Object.keys(KEYS_LEFT_OUT_OF_BACKUPS)]);
        expect([...used].filter(key => !known.has(key)).sort()).toEqual([]);
    });
});
