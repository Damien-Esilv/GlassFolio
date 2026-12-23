import { describe, expect, it } from 'vitest';
import {
    getBundledEntries,
    getRegistryEntry,
    getRegistryInfo,
    listRegistryTaxYears,
    resolveRegistryEntry,
} from '../../../../../src/services/tax/registry/loadRegistry';

describe('loadRegistry (TGLA-351)', () => {
    it('lists the tax years of each country', () => {
        expect(listRegistryTaxYears('FR')).toEqual(['2024', '2025', '2026']);
        expect(listRegistryTaxYears('UK')).toEqual(['2024-25', '2025-26', '2026-27']);
        expect(getBundledEntries()).toHaveLength(6);
    });

    it('carries the latest earlier entry over to a year without its own, and the earliest to an older year', () => {
        const later = resolveRegistryEntry('FR', '2028');
        expect(later?.entry.taxYear).toBe('2026');
        expect(later?.carriedOver).toBe(true);
        const older = resolveRegistryEntry('FR', '2019');
        expect(older?.entry.taxYear).toBe('2024');
        expect(resolveRegistryEntry('FR', '2025')?.carriedOver).toBe(false);
    });

    it('reads one entry per country and tax year', () => {
        expect(getRegistryEntry('FR', '2025')?.params.crypto.exemptionThreshold.value).toBe(305);
        expect(getRegistryEntry('FR', '2023')).toBeUndefined();
    });

    it('describes the vintage in use for the badge', () => {
        const info = getRegistryInfo('UK', '2026-27');
        expect(info).toMatchObject({ entryTaxYear: '2026-27', revision: 4, status: 'final', carriedOver: false, lastVerifiedAt: '2026-12-21' });
        expect(info?.sources.length).toBeGreaterThan(0);
        expect(getRegistryInfo('FR', '2027')).toMatchObject({ entryTaxYear: '2026', carriedOver: true, status: 'provisional' });
    });
});
