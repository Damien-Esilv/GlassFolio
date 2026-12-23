/**
 * Earned income of a tax year, as every jurisdiction reads it (Epic E55 — TGLA-374): salaries, unemployment benefits,
 * pensions and other taxable income, summed from the lines the user keeps (payslips read on the device, entries by
 * hand, or an estimate from the cash flow). Pure types and sums: each country applies its own deductions.
 */

export const EARNED_INCOME_KINDS = ['salary', 'unemployment', 'pension', 'other'] as const;
export type EarnedIncomeKind = typeof EARNED_INCOME_KINDS[number];

/** Where a line comes from, from the most to the least exact. */
export const EARNED_INCOME_SOURCES = ['payslip', 'manual', 'cashflow'] as const;
export type EarnedIncomeSource = typeof EARNED_INCOME_SOURCES[number];

/** What a jurisdiction receives for one tax year. */
export interface EarnedIncomeYear {
    /** Sums of the year's lines by kind, in the tax currency */
    byKind: Record<EarnedIncomeKind, number>;
    /** Actual professional expenses claimed instead of the flat deduction (France), when entered */
    actualExpenses?: number;
    /** Income tax already withheld (prélèvement à la source, PAYE), when read from payslips or a P60 */
    taxWithheld: number;
    /** Some amount is an estimate from the cash flow: net pay received, not the taxable figure */
    estimated: boolean;
    /** False when the year has no line at all: nothing is known about the income, not even that it is zero */
    known: boolean;
}

const zeroByKind = (): Record<EarnedIncomeKind, number> => ({ salary: 0, unemployment: 0, pension: 0, other: 0 });

/** A year nothing is known about. */
export const UNKNOWN_EARNED_INCOME: EarnedIncomeYear = Object.freeze({ byKind: Object.freeze(zeroByKind()), taxWithheld: 0, estimated: false, known: false }) as EarnedIncomeYear;

/** Sum of every kind. */
export function earnedIncomeTotal(income: EarnedIncomeYear): number {
    return income.byKind.salary + income.byKind.unemployment + income.byKind.pension + income.byKind.other;
}

/** The year from its lines; `known` as soon as one line exists, even at zero (a year with no income is a fact). */
export function summarizeEarnedIncome(lines: ReadonlyArray<{ kind: EarnedIncomeKind; amount: number; source: EarnedIncomeSource; taxWithheld?: number }>, actualExpenses?: number): EarnedIncomeYear {
    const byKind = zeroByKind();
    let taxWithheld = 0;
    for (const line of lines) {
        byKind[line.kind] += Math.max(0, line.amount);
        taxWithheld += Math.max(0, line.taxWithheld ?? 0);
    }
    return {
        byKind,
        ...(actualExpenses !== undefined && actualExpenses > 0 ? { actualExpenses } : {}),
        taxWithheld,
        estimated: lines.some(line => line.source === 'cashflow'),
        known: lines.length > 0,
    };
}
