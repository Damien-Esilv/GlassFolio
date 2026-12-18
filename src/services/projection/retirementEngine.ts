/**
 * Retirement estimate (Epic E43 — TGLA-318): at what age the projected savings, after the exit tax and in today's
 * money, can pay the wanted monthly income. The pension only counts from the age it starts, so retiring earlier
 * means the savings must cover the whole income: a cautious reading, never a promise.
 */
import { RETIREMENT_MAX_AGE, type ProjectionScenario } from '../../config/projectionScenarios';
import { projectScenario, type ProjectionSettings } from './projectionEngine';

export interface RetirementSettings {
    currentAge: number;
    /** Wanted income once retired, per month, in today's money */
    monthlyIncome: number;
    /** Expected state pension, per month, in today's money */
    monthlyPension: number;
    /** Age the pension starts */
    pensionAge: number;
    /** Share of the savings withdrawn each year, in % */
    withdrawalRatePct: number;
}

export interface RetirementEstimate {
    /** First age at which the savings are enough; null when not before RETIREMENT_MAX_AGE */
    age: number | null;
    /** Capital needed at that age (or at the last age checked) */
    capitalNeeded: number;
    /** Savings at that age (or at the last age checked), net of exit tax, in today's money */
    capitalReached: number;
}

/** Capital the savings must hold to pay the gap between the wanted income and the pension at `age`. */
export function requiredCapital(retirement: RetirementSettings, age: number): number {
    const pension = age >= retirement.pensionAge ? retirement.monthlyPension : 0;
    const yearlyGap = Math.max(0, retirement.monthlyIncome - pension) * 12;
    const rate = retirement.withdrawalRatePct / 100;
    return rate > 0 ? yearlyGap / rate : Number.POSITIVE_INFINITY;
}

export function estimateRetirement(
    scenario: ProjectionScenario,
    settings: Omit<ProjectionSettings, 'scenarioIds' | 'overrides'>,
    retirement: RetirementSettings,
    taxYear?: string,
): RetirementEstimate {
    const startAge = Math.floor(retirement.currentAge);
    const years = Math.max(0, RETIREMENT_MAX_AGE - startAge);
    const points = projectScenario(scenario, { ...settings, years }, taxYear).points;
    for (const point of points) {
        const age = startAge + point.year;
        const needed = requiredCapital(retirement, age);
        if (point.netReal >= needed) return { age, capitalNeeded: Math.round(needed), capitalReached: Math.round(point.netReal) };
    }
    const last = points[points.length - 1];
    return {
        age: null,
        capitalNeeded: Math.round(requiredCapital(retirement, startAge + (last?.year ?? 0))),
        capitalReached: Math.round(last?.netReal ?? 0),
    };
}
