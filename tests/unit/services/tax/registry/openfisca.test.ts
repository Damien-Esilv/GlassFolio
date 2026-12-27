/** What OpenFisca says of a year's value, and since when (TGLA-393). */
import { describe, expect, it } from 'vitest';
import { FR_PARAMETER_MAP, officialValue, trimOpenFiscaParameter } from '../../../../../src/services/tax/registry/sources/openfisca.mjs';

const values = (dated: Record<string, unknown>) => ({ id: 'x', values: dated, lastValueStillValidOn: null });

describe('officialValue', () => {
    it('reads the value in force at the end of the year, with the day it dates from', () => {
        const crds = values({ '1996-02-01': 0.005, '2026-01-01': 0.006 });
        expect(officialValue(crds, { path: 'p', id: 'x' }, '2026')).toEqual({ value: 0.006, from: '2026-01-01' });
        expect(officialValue(crds, { path: 'p', id: 'x' }, '2025')).toEqual({ value: 0.005, from: '1996-02-01' });
        expect(officialValue(crds, { path: 'p', id: 'x' }, '1990')).toBeNull();
    });

    it('reads nothing from a repealed or damaged value', () => {
        expect(officialValue(values({ '2020-01-01': 5, '2026-01-01': null }), { path: 'p', id: 'x' }, '2026')).toBeNull();
        expect(officialValue(values({ '2026-01-01': 'abc' }), { path: 'p', id: 'x' }, '2026')).toBeNull();
        expect(officialValue(undefined, { path: 'p', id: 'x' }, '2026')).toBeNull();
        expect(officialValue(values('oops' as never), { path: 'p', id: 'x' }, '2026')).toBeNull();
    });

    it('takes the ceilings of retirement savings from the social security ceiling of the year before', () => {
        const pass = values({ '2024-01-01': 46368, '2025-01-01': 47100 });
        const ceiling = { path: 'p', id: 'x', read: 'previousYear' as const, factor: 0.8 };
        expect(officialValue(pass, ceiling, '2025')).toEqual({ value: 37094, from: '2025-01-01' });
        expect(officialValue(pass, ceiling, '2026')).toEqual({ value: 37680, from: '2026-01-01' });
        // Not known yet: the ceiling of 2026 is missing, what is left dates from the year before
        expect(officialValue(pass, ceiling, '2027')).toEqual({ value: 37680, from: '2026-01-01' });
    });

    it('takes the student exemption from the minimum wage, month by month', () => {
        const smic = values({ '2024-01-01': 1766.92, '2024-11-01': 1801.8, '2026-01-01': 1823.03, '2026-06-01': 1867.02 });
        const student = { path: 'p', id: 'x', read: 'monthlyAverage' as const, factor: 3 };
        expect(officialValue(smic, student, '2024')).toEqual({ value: 5318, from: '2024-01-01' });
        expect(officialValue(smic, student, '2026')).toEqual({ value: 5546, from: '2026-01-01' });
        // No change that year: the amount is right, and dates from the last raise
        expect(officialValue(smic, student, '2025')).toEqual({ value: 5405, from: '2024-11-01' });
    });

    it('follows an amount that changes during the year', () => {
        const aid = values({ '2023-01-01': 1000, '2025-10-14': 2000 });
        const cap = { path: 'p', id: 'x', read: 'schedule' as const };
        expect(officialValue(aid, cap, '2025')).toEqual({ value: [{ from: '2025-01-01', amount: 1000 }, { from: '2025-10-14', amount: 2000 }], from: '2025-10-14' });
        expect(officialValue(aid, cap, '2026')).toEqual({ value: [{ from: '2026-01-01', amount: 2000 }], from: '2025-10-14' });
    });

    it('reads a scale', () => {
        const parameter = { id: 'x', brackets: { '2025-01-01': { '0': 0, '11600': 0.11 } }, lastValueStillValidOn: null };
        expect(officialValue(parameter, { path: 'p', id: 'x', read: 'brackets' }, '2025')).toEqual({ value: [{ from: 0, to: 11600, rate: 0 }, { from: 11600, to: null, rate: 0.11 }], from: '2025-01-01' });
    });

    it('links each value once', () => {
        const paths = FR_PARAMETER_MAP.map(({ path }) => path);
        expect(new Set(paths).size).toBe(paths.length);
        expect(paths.length).toBeGreaterThan(60);
    });

    it('keeps only what the comparison reads', () => {
        expect(trimOpenFiscaParameter({ id: 'x', values: { a: 1 }, metadata: { last_value_still_valid_on: '2026-01-01', notes: {} } })).toEqual({ id: 'x', values: { a: 1 }, lastValueStillValidOn: '2026-01-01' });
    });
});
