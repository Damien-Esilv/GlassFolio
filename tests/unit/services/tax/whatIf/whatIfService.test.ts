/** « What if… »: a marriage, a child or a pension payment before it happens, for both countries (TGLA-400). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
vi.mock('../../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));

import type { FiscalProfile } from '../../../../../src/types/types.backend';
import { db } from '../../../../../src/services/db';
import { declarationService } from '../../../../../src/services/tax/declaration/declarationService';
import type { HouseholdYear } from '../../../../../src/services/tax/household/household';
import { householdService, type HouseholdInput } from '../../../../../src/services/tax/household/householdService';
import { earnedIncomeService } from '../../../../../src/services/tax/income/earnedIncomeService';
import { taxReportService } from '../../../../../src/services/tax/taxReportService';
import { whatIfService } from '../../../../../src/services/tax/whatIf/whatIfService';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } } as FiscalProfile;
const UK = { jurisdiction: 'UK', byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 } } } as FiscalProfile;
const single: HouseholdYear = { status: 'single', filing: 'own', birthDate: '1990-01-01', dependants: [] };
const alex = { id: 'partner', relation: 'partner' as const, name: 'Alex' };

const salary = (jurisdiction: 'FR' | 'UK', amount: number, memberId?: string) => earnedIncomeService.addLine({
    jurisdiction, taxYear: jurisdiction === 'FR' ? '2025' : '2025-26', kind: 'salary', label: 'Job', amount, source: 'manual', ...(memberId ? { memberId } : {}),
});
const home = (jurisdiction: 'FR' | 'UK', year: Partial<HouseholdYear> = {}, members: HouseholdInput['members'] = []) =>
    householdService.save(jurisdiction, jurisdiction === 'FR' ? '2025' : '2025-26', { members, year: { ...single, ...year } });
const total = async (profile: FiscalProfile, taxYear: string) => (await declarationService.load(taxYear, profile)).returns.reduce((sum, item) => sum + item.total, 0);
const factOf = (result: Awaited<ReturnType<typeof whatIfService.simulate>>, key: string) => ('facts' in result ? result.facts.find(fact => fact.key === key) : undefined);

beforeEach(() => {
    localStorage.clear();
    taxReportService.clearCache();
    for (const read of ['getUnifiedTransactions', 'getAccounts', 'getInstitutes', 'getInstruments'] as const) vi.spyOn(db, read).mockReturnValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('what if, in France', () => {
    it('compares the couple on one return with each on their own', async () => {
        await home('FR');
        await salary('FR', 60_000);
        const alone = await total(FR, '2025');
        const result = await whatIfService.simulate('2025', FR, { kind: 'union', partnerIncome: 0 });
        expect(result).toMatchObject({ status: 'done', before: alone });
        if (result.status !== 'done') return;
        expect(result.after).toBeLessThan(alone);
        expect(result.gain).toBe(result.before - result.after);
        expect(factOf(result, 'shares')?.params).toEqual({ sharesBefore: 1, sharesAfter: 2 });

        // What the app would work out once they are married, and nothing kept
        expect(householdService.members()).toEqual([]);
        expect(await total(FR, '2025')).toBe(alone);
        await home('FR', { status: 'married' }, [alex]);
        expect(await total(FR, '2025')).toBe(result.after);
    });

    it('counts what the partner pays alone today', async () => {
        await home('FR');
        await salary('FR', 60_000);
        const alone = await total(FR, '2025');
        const result = await whatIfService.simulate('2025', FR, { kind: 'union', partnerIncome: 60_000 });
        // Two equal incomes: a union changes nothing
        expect(result).toMatchObject({ status: 'done', before: alone * 2, gain: 0 });
    });

    it('takes what is already known of a couple who lives together', async () => {
        await home('FR', { cohabiting: true }, [alex]);
        await salary('FR', 60_000);
        await salary('FR', 20_000, 'partner');
        const today = await total(FR, '2025');
        const result = await whatIfService.simulate('2025', FR, { kind: 'union' });
        expect(result).toMatchObject({ status: 'done', before: today });
        expect(result.status === 'done' && result.gain > 0).toBe(true);
    });

    it('adds children, a half share each and a whole one from the third', async () => {
        await home('FR', { status: 'married' }, [alex]);
        await salary('FR', 100_000);
        const today = await total(FR, '2025');
        const one = await whatIfService.simulate('2025', FR, { kind: 'child', children: 1 });
        expect(one).toMatchObject({ status: 'done', before: today });
        expect(factOf(one, 'shares')?.params).toEqual({ sharesBefore: 2, sharesAfter: 2.5 });
        expect(factOf(await whatIfService.simulate('2025', FR, { kind: 'child', children: 3 }), 'shares')?.params).toEqual({ sharesBefore: 2, sharesAfter: 4 });
        // The gain of a half share has a ceiling
        expect(one.status === 'done' && one.gain).toBe(1_807);
        expect(factOf(one, 'halfShareCap')?.params).toEqual({ amount: 1_807 });
    });

    it('takes a retirement payment off the income, up to the limit of the notice', async () => {
        await home('FR');
        await salary('FR', 60_000);
        const today = await total(FR, '2025');
        const small = await whatIfService.simulate('2025', FR, { kind: 'retirement', payment: 2_000 });
        // 30% band
        expect(small).toMatchObject({ status: 'done', before: today, gain: 600 });
        expect(factOf(small, 'netCost')?.params).toEqual({ amount: 1_400 });
        const big = await whatIfService.simulate('2025', FR, { kind: 'retirement', payment: 20_000 });
        expect(factOf(big, 'aboveCap')?.params?.excess).toBeGreaterThan(0);
        expect(factOf(big, 'capUnknown')).toBeTruthy();
    });

    it('gives no deduction from the age the law sets, since 2026', async () => {
        await householdService.save('FR', '2026', { members: [], year: { ...single, birthDate: '1950-05-05' } });
        await earnedIncomeService.addLine({ jurisdiction: 'FR', taxYear: '2026', kind: 'pension', label: 'Pension', amount: 60_000, source: 'manual' });
        const result = await whatIfService.simulate('2026', FR, { kind: 'retirement', payment: 2_000 });
        expect(result).toMatchObject({ status: 'done', gain: 0 });
        expect(factOf(result, 'retirementAge')?.params).toEqual({ age: 70 });
    });

    it('says why it cannot tell', async () => {
        await home('FR');
        expect(await whatIfService.simulate('2025', FR, { kind: 'child', children: 1 })).toEqual({ status: 'blocked', reason: 'incomeMissing' });
        await salary('FR', 60_000);
        expect(await whatIfService.simulate('2025', FR, { kind: 'union' })).toEqual({ status: 'blocked', reason: 'partnerIncomeMissing' });
        await home('FR', { status: 'married' }, [alex]);
        expect(await whatIfService.simulate('2025', FR, { kind: 'union', partnerIncome: 1 })).toEqual({ status: 'blocked', reason: 'alreadyUnited' });
        await home('FR', { filing: 'attached' });
        expect(await whatIfService.simulate('2025', FR, { kind: 'retirement', payment: 500 })).toEqual({ status: 'blocked', reason: 'attached' });
        expect(await whatIfService.simulate('2025', undefined, { kind: 'retirement', payment: 500 })).toEqual({ status: 'blocked', reason: 'noCountry' });
    });

    it('says plainly that someone who owes nothing gains nothing', async () => {
        await home('FR');
        await salary('FR', 8_000);
        const result = await whatIfService.simulate('2025', FR, { kind: 'retirement', payment: 500 });
        expect(result).toMatchObject({ status: 'done', before: 0, after: 0, gain: 0 });
        expect(factOf(result, 'nothingOwed')).toBeTruthy();
    });

    it('refuses what makes no sense', async () => {
        await home('FR');
        await salary('FR', 30_000);
        for (const request of [{ kind: 'child', children: 0 }, { kind: 'child', children: 1.5 }, { kind: 'retirement', payment: -3 }, { kind: 'retirement', payment: 0 }, { kind: 'union', partnerIncome: Number.NaN }] as const) {
            expect(await whatIfService.simulate('2025', FR, request)).toEqual({ status: 'blocked', reason: 'invalid' });
        }
    });
});

describe('what if, in the United Kingdom', () => {
    it('gives the unused allowance of the lower earner to the other', async () => {
        await home('UK');
        await salary('UK', 30_000);
        const result = await whatIfService.simulate('2025-26', UK, { kind: 'union', partnerIncome: 5_000 });
        expect(result).toMatchObject({ status: 'done', gain: 252 });
        expect(factOf(result, 'marriageAllowance')?.params).toMatchObject({ transfer: 1_260 });
    });

    it('says when a marriage changes nothing', async () => {
        await home('UK');
        await salary('UK', 60_000);
        const result = await whatIfService.simulate('2025-26', UK, { kind: 'union', partnerIncome: 5_000 });
        expect(result).toMatchObject({ status: 'done', gain: 0 });
        expect(factOf(result, 'marriageAllowanceBand')).toBeTruthy();
    });

    it('taxes both partners with the bands of their nation', async () => {
        await home('UK');
        await salary('UK', 30_000);
        const scottish = { ...UK, subdivisionId: 'scotland' } as FiscalProfile;
        expect(await whatIfService.simulate('2025-26', scottish, { kind: 'union', partnerIncome: 30_000 })).toMatchObject({ status: 'done', before: 6_965.64 });
    });

    it('counts Child Benefit, and what a high income pays back', async () => {
        await home('UK');
        await salary('UK', 30_000);
        const usual = await whatIfService.simulate('2025-26', UK, { kind: 'child', children: 2 });
        // 52 weeks at £26.05 and £17.25
        expect(usual).toMatchObject({ status: 'done', gain: 2_251.6 });
        expect(factOf(usual, 'childBenefit')?.params).toEqual({ amount: 2_251.6 });

        await salary('UK', 40_000);
        const high = await whatIfService.simulate('2025-26', UK, { kind: 'child', children: 2 });
        expect(factOf(high, 'childBenefitCharge')?.params).toMatchObject({ amount: 1_125 });
        expect(high.status === 'done' && high.gain).toBeCloseTo(1_126.6, 2);
    });

    it('counts a second child at the lower rate', async () => {
        await home('UK', { dependants: [{ memberId: 'kid', care: 'full' }] }, [{ id: 'kid', relation: 'child', name: 'Lou' }]);
        await salary('UK', 30_000);
        expect(await whatIfService.simulate('2025-26', UK, { kind: 'child', children: 1 })).toMatchObject({ status: 'done', gain: 897 });
    });

    it('charges the partner when they earn more', async () => {
        await home('UK', { status: 'married' }, [alex]);
        await salary('UK', 30_000);
        await salary('UK', 90_000, 'partner');
        expect(await whatIfService.simulate('2025-26', UK, { kind: 'child', children: 1 })).toMatchObject({ status: 'done', gain: expect.closeTo(0.6, 2) });
    });

    it('counts what the provider adds to a pension payment and the relief above it', async () => {
        await home('UK');
        await salary('UK', 70_000);
        const today = await total(UK, '2025-26');
        const result = await whatIfService.simulate('2025-26', UK, { kind: 'retirement', payment: 8_000 });
        expect(factOf(result, 'topUp')?.params).toEqual({ amount: 2_000, gross: 10_000 });
        expect(result).toMatchObject({ status: 'done', before: today, after: today - 2_000, gain: 4_000 });
        expect(factOf(result, 'netCost')?.params).toEqual({ amount: 6_000 });
    });

    it('limits the relief to the earnings of the year', async () => {
        await home('UK');
        await salary('UK', 10_000);
        const result = await whatIfService.simulate('2025-26', UK, { kind: 'retirement', payment: 9_000 });
        expect(factOf(result, 'aboveEarnings')?.params).toEqual({ limit: 8_000 });
        expect(factOf(result, 'topUp')?.params).toEqual({ amount: 2_000, gross: 11_000 });
    });
});

it('lists what a country can work out, and nothing without one', () => {
    expect(whatIfService.kinds(FR)).toEqual(['union', 'child', 'retirement']);
    expect(whatIfService.kinds(UK)).toEqual(['union', 'child', 'retirement']);
    expect(whatIfService.kinds(undefined)).toEqual([]);
});
