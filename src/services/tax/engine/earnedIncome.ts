/**
 * Earned income of a tax year, as every jurisdiction reads it (Epic E55 — TGLA-374): salaries, unemployment benefits,
 * pensions and other taxable income, summed from the lines the user keeps (payslips read on the device, entries by
 * hand, or an estimate from the cash flow). Pure types and sums: each country applies its own deductions.
 */

import { SELF_ID } from '../household/household';

export const EARNED_INCOME_KINDS = ['salary', 'unemployment', 'pension', 'other'] as const;
export type EarnedIncomeKind = typeof EARNED_INCOME_KINDS[number];

/** Where a line comes from, from the most to the least exact. */
export const EARNED_INCOME_SOURCES = ['payslip', 'manual', 'cashflow'] as const;
export type EarnedIncomeSource = typeof EARNED_INCOME_SOURCES[number];

/**
 * What kind of salary or pension a line is, when a country taxes it differently (Epic E58 — TGLA-379): a student job,
 * an apprentice's or an intern's pay; a disability pension, support received from a relative. Ordinary when absent.
 */
export const EARNED_INCOME_NATURES = ['ordinary', 'student_job', 'apprenticeship', 'internship', 'disability', 'support'] as const;
export type EarnedIncomeNature = typeof EARNED_INCOME_NATURES[number];

/** The year of one person of the household. */
export interface PersonEarnedIncome {
    memberId: string;
    byKind: Record<EarnedIncomeKind, number>;
    /** The part of these amounts that has a nature of its own */
    byNature: Record<EarnedIncomeNature, number>;
    actualExpenses?: number;
    taxWithheld: number;
}

/** What a jurisdiction receives for one tax year. */
export interface EarnedIncomeYear {
    /** Sums of the year's lines by kind, in the tax currency */
    byKind: Record<EarnedIncomeKind, number>;
    /** The same, person by person: the user first */
    people: PersonEarnedIncome[];
    /** Actual professional expenses the user claims instead of the flat deduction (France), when entered */
    actualExpenses?: number;
    /** Income tax already withheld (prélèvement à la source, PAYE), when read from payslips or a P60 */
    taxWithheld: number;
    /** Some amount is an estimate from the cash flow: net pay received, not the taxable figure */
    estimated: boolean;
    /** False when the year has no line at all: nothing is known about the income, not even that it is zero */
    known: boolean;
}

const zeroByKind = (): Record<EarnedIncomeKind, number> => ({ salary: 0, unemployment: 0, pension: 0, other: 0 });
const zeroByNature = (): Record<EarnedIncomeNature, number> => ({ ordinary: 0, student_job: 0, apprenticeship: 0, internship: 0, disability: 0, support: 0 });

/** A year nothing is known about. */
export const UNKNOWN_EARNED_INCOME: EarnedIncomeYear = Object.freeze({ byKind: Object.freeze(zeroByKind()), people: Object.freeze([]) as unknown as PersonEarnedIncome[], taxWithheld: 0, estimated: false, known: false }) as EarnedIncomeYear;

/** Sum of every kind. */
export function earnedIncomeTotal(income: Pick<EarnedIncomeYear, 'byKind'>): number {
    return income.byKind.salary + income.byKind.unemployment + income.byKind.pension + income.byKind.other;
}

export interface EarnedIncomeEntry {
    kind: EarnedIncomeKind;
    amount: number;
    source: EarnedIncomeSource;
    nature?: EarnedIncomeNature;
    taxWithheld?: number;
    /** The user when absent */
    memberId?: string;
}

/**
 * The year from its lines; `known` as soon as one line exists, even at zero (a year with no income is a fact).
 * Actual costs are the user's, or given person by person.
 */
export function summarizeEarnedIncome(lines: readonly EarnedIncomeEntry[], actualExpenses?: number | Readonly<Record<string, number>>): EarnedIncomeYear {
    const costs: Readonly<Record<string, number>> = typeof actualExpenses === 'number' ? { [SELF_ID]: actualExpenses } : actualExpenses ?? {};
    const people = new Map<string, PersonEarnedIncome>();
    const byKind = zeroByKind();
    let taxWithheld = 0;
    for (const line of [...lines].sort((a, b) => Number((b.memberId ?? SELF_ID) === SELF_ID) - Number((a.memberId ?? SELF_ID) === SELF_ID))) {
        const memberId = line.memberId ?? SELF_ID;
        const person = people.get(memberId) ?? { memberId, byKind: zeroByKind(), byNature: zeroByNature(), taxWithheld: 0, ...(costs[memberId] > 0 ? { actualExpenses: costs[memberId] } : {}) };
        people.set(memberId, person);
        const amount = Math.max(0, line.amount);
        const withheld = Math.max(0, line.taxWithheld ?? 0);
        byKind[line.kind] += amount;
        person.byKind[line.kind] += amount;
        person.byNature[line.nature ?? 'ordinary'] += amount;
        person.taxWithheld += withheld;
        taxWithheld += withheld;
    }
    return {
        byKind,
        people: [...people.values()],
        ...(costs[SELF_ID] > 0 ? { actualExpenses: costs[SELF_ID] } : {}),
        taxWithheld,
        estimated: lines.some(line => line.source === 'cashflow'),
        known: lines.length > 0,
    };
}
