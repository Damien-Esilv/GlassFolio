/**
 * Wealth projection engine (Epic E43 — TGLA-318): pure functions, no storage, no React.
 *
 * A projection grows a starting amount and a monthly contribution for a number of years: the yearly return
 * minus the yearly fees compounds every month, contributions arrive at the end of each month. Each year gives
 * what was paid in, the value, what the fees cost (the value without fees minus the value), the value after the
 * tax due on the gain if everything were withdrawn that year, and that net value in today's money.
 *
 * The exit tax depends on the wrapper: the year's PFU for a CTO, the PEA rule for the plan's age (taxRules.ts),
 * the life insurance rule for the contract's age (projectionScenarios.ts), none for a Livret A.
 */
import { getFiscalRulesOrThrow } from '../fiscal/taxRules';
import {
    LIFE_INSURANCE_TAX,
    type ProjectionScenario,
    type ProjectionWrapper,
} from '../../config/projectionScenarios';
import type { RetirementSettings } from './retirementEngine';
import { withAllocation, type AllocationSettings } from './allocationScenario';

export interface ProjectionInput {
    /** Amount already invested */
    initial: number;
    /** Paid in at the end of every month */
    monthlyContribution: number;
    /** Length of the projection, in whole years */
    years: number;
    grossReturnPct: number;
    annualFeesPct: number;
    wrapper: ProjectionWrapper;
    /** Yearly inflation, in %, for the value in today's money */
    inflationPct?: number;
    /** Age of the PEA or life insurance contract today, in years (0: opened now) */
    wrapperAgeYears?: number;
    /** Fiscal year whose rates apply (the current one by default) */
    taxYear?: string;
}

export interface ProjectionPoint {
    year: number;
    contributed: number;
    /** Value after fees, before the exit tax */
    value: number;
    /** What the fees cost so far: the same money without fees, minus the value */
    feesCost: number;
    /** Tax due on the gain if everything were withdrawn this year */
    exitTax: number;
    /** Value minus the exit tax */
    net: number;
    /** Net value in today's money */
    netReal: number;
}

export interface ProjectionResult {
    points: ProjectionPoint[];
    /** True when the payments into a PEA go beyond its deposit ceiling */
    exceedsDepositCap: boolean;
    /** First year whose payments go beyond the PEA ceiling (null when they never do) */
    depositCapYear: number | null;
    /** The PEA deposit ceiling of the tax year */
    depositCap: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const currentTaxYear = (): string => String(new Date().getUTCFullYear());

/** Monthly rate equivalent to a yearly return net of fees. */
export function monthlyRate(grossReturnPct: number, annualFeesPct: number): number {
    const yearly = 1 + (grossReturnPct - annualFeesPct) / 100;
    return yearly > 0 ? Math.pow(yearly, 1 / 12) - 1 : -1;
}

/** Closed-form future value after `months`: the start amount compounded plus the annuity of the contributions. */
export function futureValue(initial: number, monthlyContribution: number, rate: number, months: number): number {
    const growth = Math.pow(1 + rate, months);
    const annuity = rate === 0 ? months : (growth - 1) / rate;
    return initial * growth + monthlyContribution * annuity;
}

/** Tax due on `gain` when withdrawing everything from the wrapper at the given age. */
export function exitTax(wrapper: ProjectionWrapper, gain: number, ageYears: number, taxYear: string = currentTaxYear()): number {
    if (gain <= 0 || wrapper === 'savings_account') return 0;
    const rules = getFiscalRulesOrThrow(taxYear);
    if (wrapper === 'cto') return gain * rules.pfu.totalRate;
    if (wrapper === 'pea') {
        const rule = rules.pea.taxByAge.find(entry => ageYears >= entry.minAgeYears && ageYears < entry.maxAgeYears)
            ?? rules.pea.taxByAge[rules.pea.taxByAge.length - 1];
        return gain * (rule.incomeTaxRate + rule.socialRate);
    }
    const social = gain * LIFE_INSURANCE_TAX.socialRate;
    if (ageYears < LIFE_INSURANCE_TAX.reducedAfterYears) return social + gain * LIFE_INSURANCE_TAX.incomeTaxRateBefore;
    return social + Math.max(0, gain - LIFE_INSURANCE_TAX.allowanceSingle) * LIFE_INSURANCE_TAX.incomeTaxRateAfter;
}

export function projectWealth(input: ProjectionInput): ProjectionResult {
    const years = Math.max(0, Math.floor(input.years));
    const initial = Math.max(0, input.initial);
    const monthly = Math.max(0, input.monthlyContribution);
    const taxYear = input.taxYear ?? currentTaxYear();
    const inflation = (input.inflationPct ?? 0) / 100;
    const startAge = Math.max(0, input.wrapperAgeYears ?? 0);
    const rate = monthlyRate(input.grossReturnPct, input.annualFeesPct);
    const rateWithoutFees = monthlyRate(input.grossReturnPct, 0);

    const points: ProjectionPoint[] = [];
    for (let year = 0; year <= years; year += 1) {
        const months = year * 12;
        const contributed = initial + monthly * months;
        const value = Math.max(0, futureValue(initial, monthly, rate, months));
        const withoutFees = Math.max(0, futureValue(initial, monthly, rateWithoutFees, months));
        const tax = exitTax(input.wrapper, value - contributed, startAge + year, taxYear);
        const net = value - tax;
        points.push({
            year,
            contributed: round2(contributed),
            value: round2(value),
            feesCost: round2(Math.max(0, withoutFees - value)),
            exitTax: round2(tax),
            net: round2(net),
            netReal: round2(net / Math.pow(1 + inflation, year)),
        });
    }

    const cap = getFiscalRulesOrThrow(taxYear).pea.maxDeposit;
    const exceedsDepositCap = input.wrapper === 'pea' && initial + monthly * years * 12 > cap;
    let depositCapYear: number | null = null;
    if (exceedsDepositCap) {
        depositCapYear = 0;
        while (initial + monthly * depositCapYear * 12 <= cap) depositCapYear += 1;
    }
    return { points, exceedsDepositCap, depositCapYear, depositCap: cap };
}

export interface ProjectionSettings {
    initial: number;
    monthlyContribution: number;
    years: number;
    inflationPct: number;
    wrapperAgeYears: number;
    scenarioIds: string[];
    /** Assumptions the user changed, by scenario id */
    overrides: Record<string, { grossReturnPct?: number; annualFeesPct?: number }>;
    /** Retirement estimate inputs (see retirementEngine.ts) */
    retirement?: RetirementSettings;
    /** The user's own allocation (see allocationScenario.ts) */
    allocation?: AllocationSettings;
}

/** A scenario with the user's changes applied. */
export function applyOverrides(scenario: ProjectionScenario, overrides: ProjectionSettings['overrides']): ProjectionScenario {
    const own = overrides[scenario.id];
    if (!own) return scenario;
    return {
        ...scenario,
        grossReturnPct: Number.isFinite(own.grossReturnPct) ? Number(own.grossReturnPct) : scenario.grossReturnPct,
        annualFeesPct: Number.isFinite(own.annualFeesPct) ? Number(own.annualFeesPct) : scenario.annualFeesPct,
    };
}

/** A scenario as the page shows it: the own allocation filled in, then the user's changes applied. */
export function resolveScenario(scenario: ProjectionScenario, settings: Pick<ProjectionSettings, 'overrides' | 'allocation'>): ProjectionScenario {
    return applyOverrides(withAllocation(scenario, settings.allocation), settings.overrides);
}

export function projectScenario(scenario: ProjectionScenario, settings: Omit<ProjectionSettings, 'scenarioIds' | 'overrides'>, taxYear?: string): ProjectionResult {
    return projectWealth({
        initial: settings.initial,
        monthlyContribution: settings.monthlyContribution,
        years: settings.years,
        grossReturnPct: scenario.grossReturnPct,
        annualFeesPct: scenario.annualFeesPct,
        wrapper: scenario.wrapper,
        inflationPct: settings.inflationPct,
        wrapperAgeYears: scenario.wrapper === 'pea' || scenario.wrapper === 'life_insurance' ? settings.wrapperAgeYears : 0,
        taxYear,
    });
}
