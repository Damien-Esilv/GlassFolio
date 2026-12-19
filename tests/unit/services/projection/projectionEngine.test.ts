import { describe, it, expect } from 'vitest';
import {
    applyOverrides,
    exitTax,
    futureValue,
    monthlyRate,
    projectWealth,
} from '../../../../src/services/projection/projectionEngine';
import { LIFE_INSURANCE_TAX, PROFILE_ALLOCATIONS, PROJECTION_SCENARIOS, getProjectionScenario } from '../../../../src/config/projectionScenarios';
import { getFiscalRulesOrThrow } from '../../../../src/services/fiscal/taxRules';

const YEAR = '2026';
const base = { grossReturnPct: 6, annualFeesPct: 0, wrapper: 'savings_account' as const, taxYear: YEAR };

describe('wealth projection engine (E43, TGLA-318, TGLA-323)', () => {
    it('compounds a lump sum like the closed formula P(1+r)^n', () => {
        const { points } = projectWealth({ ...base, initial: 10_000, monthlyContribution: 0, years: 10 });
        expect(points).toHaveLength(11);
        expect(points[10].value).toBeCloseTo(10_000 * Math.pow(1.06, 10), 2);
        expect(points[0]).toMatchObject({ year: 0, contributed: 10_000, value: 10_000, exitTax: 0 });
    });

    it('adds monthly contributions like the future value of an annuity', () => {
        const i = Math.pow(1.05, 1 / 12) - 1;
        const { points } = projectWealth({ ...base, grossReturnPct: 5, initial: 0, monthlyContribution: 100, years: 20 });
        expect(points[20].value).toBeCloseTo(100 * (Math.pow(1 + i, 240) - 1) / i, 1);
        expect(points[20].contributed).toBe(24_000);
        expect(futureValue(0, 100, 0, 12)).toBe(1200);
    });

    it('takes fees off the return and reports what they cost', () => {
        const withFees = projectWealth({ ...base, initial: 10_000, monthlyContribution: 0, years: 20, annualFeesPct: 2 }).points[20];
        expect(withFees.value).toBeCloseTo(10_000 * Math.pow(1.04, 20), 2);
        expect(withFees.feesCost).toBeCloseTo(10_000 * (Math.pow(1.06, 20) - Math.pow(1.04, 20)), 1);
        expect(monthlyRate(6, 2)).toBeCloseTo(Math.pow(1.04, 1 / 12) - 1, 12);
    });

    it('taxes a CTO gain at the year\'s PFU and a Livret A not at all', () => {
        const pfu = getFiscalRulesOrThrow(YEAR).pfu.totalRate;
        expect(pfu).toBeCloseTo(0.314, 3);
        expect(exitTax('cto', 1000, 3, YEAR)).toBeCloseTo(1000 * pfu, 6);
        expect(exitTax('savings_account', 1000, 3, YEAR)).toBe(0);
        expect(exitTax('cto', -500, 3, YEAR)).toBe(0);
    });

    it('taxes a PEA by its age: income tax and social levies before 5 years, social levies only after', () => {
        const rules = getFiscalRulesOrThrow(YEAR).pea.taxByAge;
        expect(exitTax('pea', 1000, 4, YEAR)).toBeCloseTo(1000 * (rules[0].incomeTaxRate + rules[0].socialRate), 6);
        expect(exitTax('pea', 1000, 5, YEAR)).toBeCloseTo(1000 * rules[1].socialRate, 6);
        const young = projectWealth({ ...base, wrapper: 'pea', initial: 10_000, monthlyContribution: 0, years: 6 }).points;
        const gain4 = young[4].value - 10_000;
        expect(young[4].exitTax).toBeCloseTo(gain4 * (rules[0].incomeTaxRate + rules[0].socialRate), 1);
        const older = projectWealth({ ...base, wrapper: 'pea', initial: 10_000, monthlyContribution: 0, years: 6, wrapperAgeYears: 3 }).points;
        expect(older[4].exitTax).toBeCloseTo(gain4 * rules[1].socialRate, 1);
    });

    it('taxes life insurance at 12.8 % before 8 years, then 7.5 % beyond the €4,600 allowance', () => {
        const social = LIFE_INSURANCE_TAX.socialRate;
        expect(exitTax('life_insurance', 10_000, 7, YEAR)).toBeCloseTo(10_000 * (0.128 + social), 6);
        expect(exitTax('life_insurance', 10_000, 8, YEAR)).toBeCloseTo(10_000 * social + 5_400 * 0.075, 6);
        expect(exitTax('life_insurance', 3_000, 9, YEAR)).toBeCloseTo(3_000 * social, 6);
    });

    it('gives the value in today\'s money with inflation, and flags payments over the PEA ceiling', () => {
        const { points, exceedsDepositCap } = projectWealth({ ...base, initial: 1000, monthlyContribution: 0, years: 10, inflationPct: 2 });
        expect(points[10].netReal).toBeCloseTo(points[10].net / Math.pow(1.02, 10), 1);
        expect(exceedsDepositCap).toBe(false);
        const cap = getFiscalRulesOrThrow(YEAR).pea.maxDeposit;
        expect(projectWealth({ ...base, wrapper: 'pea', initial: cap, monthlyContribution: 100, years: 5 }).exceedsDepositCap).toBe(true);
        expect(projectWealth({ ...base, wrapper: 'cto', initial: cap, monthlyContribution: 100, years: 5 }).exceedsDepositCap).toBe(false);
    });

    it('beats the bank managed portfolio of the same risk with each low-cost profile over 20 years (TGLA-338)', () => {
        const run = (id: string): number => {
            const scenario = getProjectionScenario(id)!;
            const points = projectWealth({ ...base, ...scenario, initial: 10_000, monthlyContribution: 200, years: 20 }).points;
            return points[20].net;
        };
        expect(run('profile_cautious')).toBeGreaterThan(run('bank_cautious'));
        expect(run('profile_balanced')).toBeGreaterThan(run('bank_balanced'));
        expect(run('profile_dynamic')).toBeGreaterThan(run('bank_dynamic'));
        // More equities, more expected growth
        expect(run('profile_dynamic')).toBeGreaterThan(run('profile_balanced'));
        expect(run('profile_balanced')).toBeGreaterThan(run('profile_cautious'));
    });

    it('sums every profile mix to 100 % and derives its return from it', () => {
        for (const [id, mix] of Object.entries(PROFILE_ALLOCATIONS)) {
            expect(Object.values(mix).reduce((sum, weight) => sum + weight, 0), id).toBe(100);
        }
        expect(getProjectionScenario('profile_cautious')?.grossReturnPct).toBe(3);
        expect(getProjectionScenario('profile_balanced')?.grossReturnPct).toBe(4.4);
        expect(getProjectionScenario('profile_dynamic')?.grossReturnPct).toBe(5.7);
    });

    it('declares every scenario once, with an id it improves on that exists', () => {
        const ids = PROJECTION_SCENARIOS.map(scenario => scenario.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const scenario of PROJECTION_SCENARIOS) {
            if (scenario.comparesTo) expect(ids).toContain(scenario.comparesTo);
        }
        const bank = getProjectionScenario('bank_dynamic')!;
        expect(applyOverrides(bank, { bank_dynamic: { annualFeesPct: 1 } })).toMatchObject({ annualFeesPct: 1, grossReturnPct: 6 });
        expect(applyOverrides(bank, {})).toBe(bank);
    });
});
