/**
 * Import history groups (TGLA-268): manual entries close a group at each other import and at each month change.
 */
import { describe, it, expect } from 'vitest';
import { groupImportHistory, type ImportHistoryItem } from '../../../../src/services/import/importHistoryGroups';
import type { ImportBatch } from '../../../../src/types/types.backend';

let counter = 0;
const batch = (importedAt: string, manual: boolean, extra: Partial<ImportBatch> = {}): ImportBatch => ({
    id: `b${++counter}`,
    ownerId: 'u',
    accountId: 'acc-1',
    importMode: 'history',
    fileName: manual ? 'manual-entry' : 'etf.csv',
    fileHash: `h${counter}`,
    transactionCount: 1,
    skippedCount: 0,
    importedAt,
    importedBy: 'u',
    status: 'completed',
    engineVersion: '1',
    ...extra,
});

/** "M3" for a group of 3 entries, "F" for a file: newest first, like the screen. */
const shape = (items: ImportHistoryItem[]): string[] => items.map(item => (item.kind === 'batch' ? 'F' : `M${item.batches.length}`));

describe('groupImportHistory', () => {
    it('gives someone who only types by hand one group per month', () => {
        const items = groupImportHistory([
            batch('2026-03-02T10:00:00', true),
            batch('2026-03-20T10:00:00', true),
            batch('2026-04-01T10:00:00', true),
            batch('2026-04-15T10:00:00', true),
            batch('2026-04-28T10:00:00', true),
        ]);
        expect(shape(items)).toEqual(['M3', 'M2']);
    });

    it('splits a month of manual entries when a file is imported in the middle', () => {
        const items = groupImportHistory([
            batch('2026-05-02T10:00:00', true, { accountId: 'crypto' }),
            batch('2026-05-09T10:00:00', true, { accountId: 'crypto' }),
            batch('2026-05-14T10:00:00', false, { accountId: 'pea' }),
            batch('2026-05-20T10:00:00', true, { accountId: 'crypto' }),
        ]);
        expect(shape(items)).toEqual(['M1', 'F', 'M2']);
    });

    it('keeps the entries of a group newest first, with their span, accounts and active count', () => {
        const items = groupImportHistory([
            batch('2026-06-03T10:00:00', true, { accountId: 'a' }),
            batch('2026-06-01T10:00:00', true, { accountId: 'b' }),
            batch('2026-06-05T10:00:00', true, { accountId: 'a', status: 'rolled_back' }),
        ]);
        const [group] = items;
        if (group.kind !== 'manual_group') throw new Error('expected a group');
        expect(group.batches.map(b => b.importedAt.slice(0, 10))).toEqual(['2026-06-05', '2026-06-03', '2026-06-01']);
        expect(group.firstAt.slice(0, 10)).toBe('2026-06-01');
        expect(group.lastAt.slice(0, 10)).toBe('2026-06-05');
        expect(group.accountIds).toEqual(['b', 'a']);
        expect(group.activeCount).toBe(2);
    });

    it('leaves file imports as they are, newest first', () => {
        const items = groupImportHistory([batch('2026-01-01T10:00:00', false), batch('2026-02-01T10:00:00', false)]);
        expect(shape(items)).toEqual(['F', 'F']);
        expect(items[0].kind === 'batch' && items[0].batch.importedAt.startsWith('2026-02')).toBe(true);
    });
});
