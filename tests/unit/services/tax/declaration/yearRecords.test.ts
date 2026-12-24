/** What the user confirms for a tax year is kept, replaced and removed (Epic E58 — TGLA-380, TGLA-381). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { TAX_DOCUMENTS_STORAGE_KEY, taxDocumentService } from '../../../../../src/services/tax/documents/taxDocumentService';
import { RENTAL_YEARS_STORAGE_KEY, rentalYearService } from '../../../../../src/services/tax/rental/rentalYearService';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));

const ifu = { jurisdiction: 'FR' as const, taxYear: '2025', kind: 'fr_ifu' as const, issuer: 'Banque A', amounts: { dividends_with_allowance: 100.004 } };

beforeEach(() => {
    appStorage.removeItem(TAX_DOCUMENTS_STORAGE_KEY);
    appStorage.removeItem(RENTAL_YEARS_STORAGE_KEY);
});

describe('taxDocumentService', () => {
    it('keeps one statement per bank and year, never the document', async () => {
        await taxDocumentService.save({ ...ifu, instituteId: 'a', fileName: 'ifu.pdf' });
        await taxDocumentService.save({ ...ifu, instituteId: 'b' });
        await taxDocumentService.save({ ...ifu, instituteId: 'a', amounts: { dividends_with_allowance: 120 } });
        const kept = await taxDocumentService.list('FR', '2025');
        expect(kept.map(({ instituteId, amounts }) => [instituteId, amounts.dividends_with_allowance])).toEqual([['b', 100], ['a', 120]]);
        expect(await taxDocumentService.list('FR', '2024')).toEqual([]);
        expect(await taxDocumentService.remove(kept[0].id)).toBe(true);
        expect(taxDocumentService.ofYear('FR', '2025')).toHaveLength(1);
    });

    it('refuses an unknown kind, year or amount', async () => {
        expect(await taxDocumentService.save({ ...ifu, kind: 'unknown' })).toEqual({ success: false, error: 'invalid_kind' });
        expect(await taxDocumentService.save({ ...ifu, taxYear: 'hier' })).toEqual({ success: false, error: 'invalid_year' });
        expect(await taxDocumentService.save({ ...ifu, amounts: { dividends_with_allowance: -1 } })).toEqual({ success: false, error: 'invalid_amount' });
    });

    it('survives a damaged store', () => {
        appStorage.setItem(TAX_DOCUMENTS_STORAGE_KEY, '{oops');
        expect(taxDocumentService.ofYear('FR', '2025')).toEqual([]);
    });
});

describe('rentalYearService', () => {
    const studio = { jurisdiction: 'FR' as const, taxYear: '2025', name: ' Studio ', kind: 'unfurnished' as const, amounts: { rents: 9_600 } };

    it('saves a property, then its corrections', async () => {
        const saved = await rentalYearService.save(studio);
        if (!saved.success) throw new Error(saved.error);
        expect(saved.rental.name).toBe('Studio');
        await rentalYearService.save({ ...saved.rental, amounts: { rents: 9_800 } });
        expect((await rentalYearService.list('FR', '2025')).map(({ amounts }) => amounts.rents)).toEqual([9_800]);
    });

    it("refuses a kind of another country, a property without a name and figures it doesn't know", async () => {
        expect(await rentalYearService.save({ ...studio, kind: 'let' })).toEqual({ success: false, error: 'invalid_kind' });
        expect(await rentalYearService.save({ ...studio, name: ' ' })).toEqual({ success: false, error: 'invalid_name' });
        expect(await rentalYearService.save({ ...studio, amounts: { surprise: 3 } as never })).toEqual({ success: false, error: 'invalid_amount' });
    });
});
