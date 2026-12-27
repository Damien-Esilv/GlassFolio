/**
 * Student and postgraduate loans repaid through the return (Epic E63 — TGLA-412): a share of the income above the
 * threshold of the plan, less what the employer already took. Pure; every figure comes from the registry.
 */
import type { UkParams } from '../../registry/schema';

export const STUDENT_LOAN_PLANS = ['plan1', 'plan2', 'plan4', 'plan5'] as const;
export type StudentLoanPlan = typeof STUDENT_LOAN_PLANS[number];

/** The plans repaid in a tax year: the others have no threshold yet */
export const plansRepaid = ({ studentLoan: rules }: UkParams): StudentLoanPlan[] => STUDENT_LOAN_PLANS.filter(plan => rules[plan] !== undefined);

export interface StudentLoan {
    /** The plan whose threshold applies: with several, the lowest one */
    plan?: StudentLoanPlan;
    postgraduate?: boolean;
    /** Taken from the pay over the year */
    deducted?: number;
    postgraduateDeducted?: number;
}

export interface LoanIncome {
    /** Pay, pensions and profits */
    earned: number;
    /** Savings, dividends, rents, benefits: counted in full above a limit, not at all below */
    unearned: number;
    /** Losses of the year and pension payments */
    deductions: number;
}

export function studentLoanRepayments(loan: StudentLoan | undefined, income: LoanIncome, { studentLoan: rules }: UkParams): { studentLoan: number; postgraduateLoan: number } {
    const liable = Math.max(0, income.earned + (income.unearned > rules.unearnedFrom.value ? income.unearned : 0) - income.deductions);
    const repay = (threshold: number | undefined, rate: number, deducted = 0): number =>
        (threshold === undefined ? 0 : Math.max(0, Math.floor(Math.round(Math.max(0, liable - threshold) * rate * 1e4) / 1e4) - Math.ceil(deducted)));
    return {
        studentLoan: loan?.plan ? repay(rules[loan.plan]?.value, rules.rate.value, loan.deducted) : 0,
        postgraduateLoan: loan?.postgraduate ? repay(rules.postgraduate.value, rules.postgraduateRate.value, loan.postgraduateDeducted) : 0,
    };
}
