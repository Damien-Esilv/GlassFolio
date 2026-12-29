/** A business over a tax year, in both countries (Epic E63 — TGLA-413). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { BACKUP_RECORD_KEYS } from '../../../../../src/services/storage/backupRecords';
import { BUSINESS_FIELDS } from '../../../../../src/services/tax/business/businessYear';
import { BUSINESS_YEARS_STORAGE_KEY, businessYearService, type BusinessYearInput } from '../../../../../src/services/tax/business/businessYearService';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));

const design: BusinessYearInput = { jurisdiction: 'UK', taxYear: '2025-26', name: 'Design', kind: 'trade', amounts: { turnover: 12_000.555, office: 300 } };

beforeEach(() => appStorage.removeItem(BUSINESS_YEARS_STORAGE_KEY));

describe('businesses of a year', () => {
    it('keeps one record per business, changes it and erases it', async () => {
        const saved = await businessYearService.save({ ...design, name: '  Design ', flags: ['accruals'], startDate: '2025-06-01' });
        if (!saved.success) throw new Error(saved.error);
        expect(saved.record).toMatchObject({ name: 'Design', amounts: { turnover: 12_000.56, office: 300 }, flags: ['accruals'], startDate: '2025-06-01' });
        await businessYearService.save({ ...design, id: saved.record.id, amounts: { turnover: 9_000 } });
        expect(await businessYearService.list('UK', '2025-26')).toEqual([expect.objectContaining({ id: saved.record.id, amounts: { turnover: 9_000 } })]);
        expect(businessYearService.ofYear('UK', '2024-25')).toEqual([]);
        expect(await businessYearService.remove(saved.record.id)).toBe(true);
        expect(businessYearService.ofYear('UK', '2025-26')).toEqual([]);
    });

    it.each([
        ['no name', { name: ' ' }, 'invalid_name'],
        ['a kind of another country', { kind: 'micro' as const }, 'invalid_kind'],
        ['an unknown year', { taxYear: '2025' }, 'invalid_year'],
        ['a negative amount', { amounts: { turnover: -1 } }, 'invalid_amount'],
        ['a figure this kind does not have', { amounts: { share: 10 } }, 'invalid_amount'],
        ['an answer this kind does not have', { flags: ['flatTax' as const] }, 'invalid_flag'],
        ['a start outside the year', { startDate: '2024-01-01' }, 'invalid_date'],
        ['an end before the start', { startDate: '2025-09-01', endDate: '2025-08-01' }, 'invalid_date'],
    ])('refuses %s', async (_name, over, error) => {
        expect(await businessYearService.save({ ...design, ...over })).toEqual({ success: false, error });
    });

    it('is part of a backup', () => {
        expect(BACKUP_RECORD_KEYS).toContain(BUSINESS_YEARS_STORAGE_KEY);
    });

    it.each(['FR', 'UK'] as const)('only asks for known figures: %s', id => {
        const { business } = getJurisdiction(id);
        expect(business.kinds.length).toBeGreaterThan(0);
        for (const kind of business.kinds) {
            expect(business.fields(kind).length, kind).toBeGreaterThan(0);
            expect(business.fields(kind).every(field => (BUSINESS_FIELDS as readonly string[]).includes(field)), kind).toBe(true);
        }
    });
});
