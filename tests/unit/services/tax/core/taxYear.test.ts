import { describe, expect, it } from 'vitest';
import { isInTaxYear, previousTaxYear, taxYearContaining, taxYearWindow, taxYearsUntil } from '../../../../../src/services/tax/core/taxYear';

describe('tax years (TGLA-352)', () => {
    it('United Kingdom: 5 April is the last day of the tax year, 6 April the first day of the next', () => {
        expect(taxYearContaining('UK', '2025-04-05')).toBe('2024-25');
        expect(taxYearContaining('UK', '2025-04-06')).toBe('2025-26');
        expect(taxYearContaining('UK', '2025-04-05T23:59:59.999Z')).toBe('2024-25');
        expect(taxYearContaining('UK', '2026-01-31')).toBe('2025-26');
        expect(taxYearContaining('UK', '2099-12-31')).toBe('2099-00');
    });

    it('France: the calendar year', () => {
        expect(taxYearContaining('FR', '2025-01-01')).toBe('2025');
        expect(taxYearContaining('FR', '2025-12-31T23:00:00Z')).toBe('2025');
        expect(taxYearContaining('FR', '2026-01-01')).toBe('2026');
    });

    it('windows include both ends', () => {
        const uk = taxYearWindow('UK', '2024-25');
        expect(uk).toEqual({ label: '2024-25', start: '2024-04-06', end: '2025-04-05' });
        expect(isInTaxYear(uk!, '2024-04-06')).toBe(true);
        expect(isInTaxYear(uk!, '2025-04-05')).toBe(true);
        expect(isInTaxYear(uk!, '2024-04-05')).toBe(false);
        expect(isInTaxYear(uk!, '2025-04-06')).toBe(false);
        const fr = taxYearWindow('FR', '2025');
        expect(isInTaxYear(fr!, '2025-01-01')).toBe(true);
        expect(isInTaxYear(fr!, '2024-12-31')).toBe(false);
        expect(taxYearWindow('UK', '2024-26')).toBeNull();
    });

    it('steps back and lists years up to today', () => {
        expect(previousTaxYear('UK', '2025-26')).toBe('2024-25');
        expect(previousTaxYear('FR', '2025')).toBe('2024');
        expect(taxYearsUntil('UK', '2024-25', '2026-12-21')).toEqual(['2024-25', '2025-26', '2026-27']);
        expect(taxYearsUntil('FR', '2024', '2026-12-21')).toEqual(['2024', '2025', '2026']);
        expect(taxYearsUntil('FR', '2030', '2026-12-21')).toEqual(['2030']);
    });
});
