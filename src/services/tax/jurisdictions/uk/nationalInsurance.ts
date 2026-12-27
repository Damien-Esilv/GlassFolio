/**
 * National Insurance of the self-employed (Epic E63 — TGLA-411): Class 4 on the profits, and Class 2 only for those who
 * choose to pay it to keep a year of State Pension. Pure; the steps and roundings are those of HMRC's own calculation.
 */
import type { UkParams } from '../../registry/schema';
import { penceDown, penceUp } from './taxBands';

export interface Class4Input {
    /** Profits of every trade and partnership of the year, after the losses brought forward */
    profits: number;
    /** Pay of the year: Class 1 already paid on it caps Class 4 (SI 2001/1004, reg. 100) */
    pay?: number;
    /** Under 16, above State Pension age, not resident */
    exempt?: boolean;
}

export function class4Contributions({ profits, pay = 0, exempt }: Class4Input, { nationalInsurance: rules }: UkParams): number {
    const [lower, upper] = [rules.lowerProfitsLimit.value, rules.upperProfitsLimit.value];
    const [main, extra] = [rules.mainRate.value, rules.upperRate.value];
    if (exempt || profits <= lower) return 0;
    const atMainRate = Math.min(profits, upper) - lower;
    const above = penceDown(Math.max(0, profits - upper) * extra);
    const alone = penceDown(atMainRate * main) + above;
    const employed = Math.ceil(Math.min(pay, upper) - lower);
    if (employed <= 0) return alone;

    // Someone who is also employed pays no more than the most a self-employed person would pay
    const class1 = penceUp(employed * rules.employeeRate.value);
    const left = Math.max(0, penceDown((upper - lower) * main) - class1);
    if (left > class1 + (profits - lower) * main) return Math.min(alone, left);
    const beyond = penceDown(Math.max(0, atMainRate - penceDown(left / main)) * extra);
    return Math.min(alone, left + beyond + above);
}

/** Sundays of the tax year: what Class 2 is counted in */
export function weeksIn(period: { start: string; end: string }): number {
    const day = 86_400_000;
    const start = Date.parse(`${period.start}T00:00:00Z`);
    const days = Math.round((Date.parse(`${period.end}T00:00:00Z`) - start) / day) + 1;
    return Array.from({ length: days }, (_, index) => new Date(start + index * day)).filter(date => date.getUTCDay() === 0).length;
}

/** Class 2 paid by choice: only below the small profits threshold, above it the year already counts. */
export function class2Contributions(profits: number, weeks: number, { nationalInsurance: rules }: UkParams): number {
    return weeks > 0 && profits < rules.smallProfitsThreshold.value ? penceDown(weeks * rules.class2Weekly.value) : 0;
}
