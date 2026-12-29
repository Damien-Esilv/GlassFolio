/** Money received once, kept year by year, and the transfers the app asks about (Epic E59 — TGLA-390). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const operations = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../../../src/services/cashflow/cashflowService', () => ({ cashflowService: { listOperations: operations.list } }));

import { appStorage } from '../../../../../src/services/storage/appStorage';
import { WINDFALLS_STORAGE_KEY, windfallService } from '../../../../../src/services/tax/windfall/windfallService';

const operation = (id: string, amount: number, over: object = {}): object => ({
    id, amount, date: '2025-05-12T10:00:00.000Z', label: id, merchantKey: id, categoryId: 'other_income', categoryKind: 'income', excluded: false, ...over,
});

describe('windfallService', () => {
    beforeEach(() => {
        appStorage.removeItem(WINDFALLS_STORAGE_KEY);
        operations.list.mockReset().mockResolvedValue([]);
    });

    it('files what is saved under the year of its date', async () => {
        const saved = await windfallService.save({ jurisdiction: 'FR', kind: 'cash_gift', date: '2025-05-12', amount: 1_000.456, tie: 'parent', from: '  Anne ' });
        expect(saved).toMatchObject({ success: true, windfall: { taxYear: '2025', amount: 1_000.46, from: 'Anne' } });
        expect((await windfallService.list('FR', '2025')).map(({ windfall, advice }) => [windfall.from, advice.verdict.key])).toEqual([['Anne', 'giftNoDuty']]);
        expect(await windfallService.list('FR', '2024')).toEqual([]);
        expect(await windfallService.save({ jurisdiction: 'UK', kind: 'gambling', date: '2025-04-05', amount: 10 })).toMatchObject({ windfall: { taxYear: '2024-25' } });
    });

    it('refuses what cannot be a sum received', async () => {
        const valid = { jurisdiction: 'FR', kind: 'cash_gift', date: '2025-05-12', amount: 100, tie: 'parent' } as const;
        expect(await windfallService.save({ ...valid, amount: 0 })).toEqual({ success: false, error: 'invalid_amount' });
        expect(await windfallService.save({ ...valid, amount: Number.NaN })).toEqual({ success: false, error: 'invalid_amount' });
        expect(await windfallService.save({ ...valid, date: '2025-02-31' })).toEqual({ success: false, error: 'invalid_date' });
        expect(await windfallService.save({ ...valid, date: '2999-01-01' })).toEqual({ success: false, error: 'invalid_date' });
        expect(await windfallService.save({ ...valid, tie: undefined })).toEqual({ success: false, error: 'missing_tie' });
        expect(await windfallService.save({ ...valid, kind: 'nothing' as 'cash_gift' })).toEqual({ success: false, error: 'invalid_kind' });
    });

    it('drops the answers that no longer apply', async () => {
        await windfallService.save({ jurisdiction: 'FR', kind: 'gambling', date: '2025-05-12', amount: 100, tie: 'parent', from: 'Anne', interest: 5 });
        const [{ windfall }] = await windfallService.list('FR', '2025');
        expect(Object.keys(windfall).sort()).toEqual(['amount', 'date', 'id', 'jurisdiction', 'kind', 'taxYear', 'updatedAt']);
    });

    it('counts the gifts of earlier years', async () => {
        await windfallService.save({ jurisdiction: 'FR', kind: 'cash_gift', date: '2024-03-01', amount: 131_865, tie: 'parent', from: 'Anne' });
        await windfallService.save({ jurisdiction: 'FR', kind: 'cash_gift', date: '2025-05-12', amount: 5_000, tie: 'parent', from: 'Anne' });
        expect((await windfallService.list('FR', '2025'))[0].advice).toMatchObject({ verdict: { key: 'giftDuty' }, duty: 250 });
    });

    it('asks where a large transfer comes from, until the user answers', async () => {
        operations.list.mockResolvedValue([operation('small', 50), operation('other', 60), operation('gran', 3_000), operation('prize', 9_000), operation('mine', 20_000, { categoryKind: 'transfer' }), operation('hidden', 20_000, { excluded: true })]);
        expect((await windfallService.unexplained('FR', '2025')).map(({ id, date }) => [id, date])).toEqual([['prize', '2025-05-12'], ['gran', '2025-05-12']]);
        expect(operations.list).toHaveBeenCalledWith({ start: '2025-01-01', end: '2026-01-01', direction: 'in', currency: 'EUR' });

        await windfallService.save({ jurisdiction: 'FR', kind: 'gambling', date: '2025-05-12', amount: 9_000, operationId: 'prize' });
        await windfallService.ignore('FR', { id: 'gran', date: '2025-05-12', amount: 3_000 });
        expect(await windfallService.unexplained('FR', '2025')).toEqual([]);
        // What was set aside is not shown as money received
        expect((await windfallService.list('FR', '2025')).map(({ windfall }) => windfall.operationId)).toEqual(['prize']);
    });

    it('changes and removes one', async () => {
        const saved = await windfallService.save({ jurisdiction: 'FR', kind: 'cash_gift', date: '2025-05-12', amount: 1_000, tie: 'parent' });
        if (!saved.success) throw new Error('not saved');
        await windfallService.save({ ...saved.windfall, declared: true });
        expect((await windfallService.list('FR', '2025')).map(({ windfall }) => windfall.declared)).toEqual([true]);
        expect(await windfallService.remove(saved.windfall.id)).toBe(true);
        expect(await windfallService.list('FR', '2025')).toEqual([]);
    });
});
