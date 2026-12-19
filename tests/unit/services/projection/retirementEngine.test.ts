import { describe, it, expect } from 'vitest';
import { estimateRetirement, requiredCapital, type RetirementSettings } from '../../../../src/services/projection/retirementEngine';
import { parseRetirementSettings } from '../../../../src/services/projection/projectionService';
import { RETIREMENT_DEFAULTS, RETIREMENT_MAX_AGE, type ProjectionScenario } from '../../../../src/config/projectionScenarios';

/** No return, no fees, no tax, no inflation: the savings are exactly what was paid in, so ages are easy to check by hand. */
const flat: ProjectionScenario = { id: 'flat', group: 'optimized', wrapper: 'savings_account', grossReturnPct: 0, annualFeesPct: 0 };
const settings = { initial: 120_000, monthlyContribution: 2_000, years: 20, inflationPct: 0, wrapperAgeYears: 0 };
const retirement: RetirementSettings = { currentAge: 35, monthlyIncome: 2_000, monthlyPension: 0, pensionAge: 64, withdrawalRatePct: 4 };

describe('retirement estimate (E43, TGLA-318)', () => {
    it('needs the yearly gap divided by the withdrawal rate, the pension counting only once it starts', () => {
        expect(requiredCapital(retirement, 60)).toBe(600_000);
        const withPension = { ...retirement, monthlyPension: 1_000 };
        expect(requiredCapital(withPension, 63)).toBe(600_000);
        expect(requiredCapital(withPension, 64)).toBe(300_000);
        expect(requiredCapital({ ...retirement, monthlyPension: 3_000 }, 70)).toBe(0);
    });

    it('finds the first age the savings cover the need', () => {
        // 120 000 + 24 000 a year reaches 600 000 after 20 years: at 55
        expect(estimateRetirement(flat, settings, retirement)).toEqual({ age: 55, capitalNeeded: 600_000, capitalReached: 600_000 });
        // 500 a month: 600 000 is never reached before 64; with a 1 000 € pension from 64 the need drops to 300 000,
        // which 120 000 + 6 000 a year reaches after 30 years: at 65
        expect(estimateRetirement(flat, { ...settings, monthlyContribution: 500 }, { ...retirement, monthlyPension: 1_000 }).age).toBe(65);
    });

    it('says when it is already within reach, or not before the last age checked', () => {
        expect(estimateRetirement(flat, { ...settings, initial: 700_000 }, retirement).age).toBe(35);
        const never = estimateRetirement(flat, { ...settings, initial: 0, monthlyContribution: 100 }, retirement);
        expect(never.age).toBeNull();
        expect(never.capitalReached).toBe(100 * 12 * (RETIREMENT_MAX_AGE - 35));
    });

    it('reads saved inputs back within range and falls back to the defaults', () => {
        expect(parseRetirementSettings(undefined)).toEqual(RETIREMENT_DEFAULTS);
        expect(parseRetirementSettings({ currentAge: 5, withdrawalRatePct: 12, monthlyIncome: 'x', pensionAge: 64.4 })).toEqual({
            ...RETIREMENT_DEFAULTS, currentAge: 18, withdrawalRatePct: 6, pensionAge: 64,
        });
    });
});
