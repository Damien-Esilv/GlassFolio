/** Facts of a year that change the tax of a single country: blindness, student loan, residence, service (Epic E63). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { consistentYear, residentOn, withPartner, type HouseholdYear } from '../../../../../src/services/tax/household/household';
import { HOUSEHOLD_STORAGE_KEY, householdService } from '../../../../../src/services/tax/household/householdService';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));

const alex = { id: 'partner', relation: 'partner' as const, name: 'Alex' };
const year = (over: Partial<HouseholdYear> = {}): HouseholdYear => ({ status: 'single', filing: 'own', dependants: [], ...over });
const save = (over: Partial<HouseholdYear>, taxYear = '2025-26') => householdService.save('UK', taxYear, { members: [alex], year: year(over) });

beforeEach(() => appStorage.removeItem(HOUSEHOLD_STORAGE_KEY));

describe('facts of a year', () => {
    it('leaves out what is said of a partner who is not there, or is someone else', () => {
        const facts = { blind: true, partnerBlind: true, veteran: true, partnerVeteran: true };
        expect(consistentYear(year(facts))).toEqual(year({ blind: true, veteran: true }));
        expect(consistentYear(year({ ...facts, status: 'married' }))).toMatchObject(facts);
        expect(withPartner(year({ ...facts, status: 'married' }), 'partner-2')).toMatchObject({ blind: true, partnerBlind: undefined, partnerVeteran: undefined });
    });

    it('only keeps a student loan plan repaid that year', async () => {
        expect(await save({ studentLoan: { plan: 'plan2', postgraduate: true } })).toEqual({ success: true });
        expect(householdService.yearOf('UK', '2025-26')?.studentLoan).toEqual({ plan: 'plan2', postgraduate: true });
        expect(await save({ studentLoan: { plan: 'plan5' } })).toEqual({ success: false, error: 'invalid_plan' });
        expect(await save({ studentLoan: { plan: 'plan5' } }, '2026-27')).toEqual({ success: true });
        expect(consistentYear(year({ studentLoan: {} }))).toEqual(year());
    });

    it('asks for the day of an arrival or a departure, within the year', async () => {
        expect(await save({ residence: { status: 'arrived' } })).toEqual({ success: false, error: 'invalid_date' });
        expect(await save({ residence: { status: 'left', date: '2024-01-01' } })).toEqual({ success: false, error: 'invalid_date' });
        expect(await save({ residence: { status: 'arrived', date: '2025-09-01', newcomer: true } })).toEqual({ success: true });
        // The next year is a whole one, still among the first ones
        expect(householdService.yearOf('UK', '2026-27')).toMatchObject({ residence: { newcomer: true }, carriedFrom: '2025-26' });
        expect(householdService.yearOf('UK', '2026-27')?.residence?.status).toBeUndefined();
    });

    it('knows the days spent as a resident', () => {
        expect(residentOn(undefined, '2025-06-01')).toBe(true);
        expect(residentOn({ status: 'abroad' }, '2025-06-01')).toBe(false);
        expect([residentOn({ status: 'arrived', date: '2025-09-01' }, '2025-08-31'), residentOn({ status: 'arrived', date: '2025-09-01' }, '2025-09-01')]).toEqual([false, true]);
        expect([residentOn({ status: 'left', date: '2025-09-01' }, '2025-09-01'), residentOn({ status: 'left', date: '2025-09-01' }, '2025-09-02')]).toEqual([true, false]);
    });
});
