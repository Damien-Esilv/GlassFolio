/**
 * From the boxes of the British return to the year its tax is worked out from (Epic E63 — TGLA-409): which amount is
 * pay, a benefit, a saving or tax already paid. Pure; the comparison with HMRC's own calculation goes through here.
 */
import type { UkParams } from '../../registry/schema';
import type { MarriageAllowanceClaim, UkYear } from './incomeTax';
import type { StudentLoan } from './studentLoan';
import { grossTrustIncome, grossUp } from './trusts';

export const WORK_COSTS = ['employment_travel_expenses', 'employment_fixed_deductions', 'employment_professional_fees', 'employment_other_expenses'] as const;
const TAX_PAID = ['employment_tax_taken_off', 'other_pensions_tax_taken_off', 'incapacity_benefit_tax_taken_off', 'other_income_tax_taken_off'] as const;
/** What lowers the tax: written up to the next pound, when income is written down */
export const RELIEFS: ReadonlySet<string> = new Set([...WORK_COSTS, ...TAX_PAID, 'pension_payments_relief_at_source', 'gift_aid_payments', 'student_loan_deducted', 'postgraduate_loan_deducted']);

export interface UkYearFacts {
    marriageAllowance?: MarriageAllowanceClaim;
    scottish?: boolean;
    blindAllowance?: number;
    residence?: UkYear['residence'];
    studentLoan?: Pick<StudentLoan, 'plan' | 'postgraduate'>;
    letting?: { profit: number; financeCosts: number };
    business?: { profits: number; losses: number; savings: number; taxPaid: number; class2Weeks: number; class4Exempt: boolean };
    /** Claims the foreign income and gains regime: foreign interest and dividends are left out */
    foreignRelief?: boolean;
}

export function ukYearOf(valueOf: (concept: string) => number, params: UkParams, facts: UkYearFacts = {}): UkYear {
    const sum = (...concepts: readonly string[]): number => concepts.reduce((total, concept) => total + valueOf(concept), 0);
    const { letting, business, studentLoan } = facts;
    const trusts = grossTrustIncome({
        discretionary: valueOf('trust_discretionary'), nonSavings: sum('trust_non_savings', 'estate_non_savings'), savings: sum('trust_savings', 'estate_savings'), dividends: sum('trust_dividends', 'estate_dividends'),
    }, params);
    // Taxed interest is entered as received: the tax taken at the basic rate is added back, then counted as paid
    const interest = grossUp(valueOf('uk_interest_taxed'), params.incomeTax.basicRate.value);
    const pay = Math.max(0, valueOf('employment_pay') - sum(...WORK_COSTS));
    const unearned = sum('jobseekers_allowance', 'other_taxable_income') + trusts.nonSavings;
    const foreign = sum('foreign_interest_small', 'foreign_dividends_small');
    const taxedAbroad = facts.foreignRelief ? 0 : 1;
    return {
        nonSavings: pay + sum('state_pension', 'other_pensions', 'incapacity_benefit', 'other_state_benefits') + unearned,
        pay,
        unearned,
        loanExempt: valueOf('incapacity_benefit'),
        stateBenefits: sum('state_pension', 'jobseekers_allowance', 'incapacity_benefit', 'other_state_benefits'),
        propertyProfit: letting?.profit,
        financeCosts: letting?.financeCosts,
        tradeProfits: business?.profits,
        tradeLosses: business?.losses,
        savings: valueOf('uk_interest_untaxed') + taxedAbroad * valueOf('foreign_interest_small') + interest.amount + trusts.savings + (business?.savings ?? 0),
        dividends: sum('uk_dividends', 'other_dividends') + taxedAbroad * valueOf('foreign_dividends_small') + trusts.dividends,
        ...(facts.foreignRelief ? { foreignRelieved: foreign } : {}),
        reliefAtSource: valueOf('pension_payments_relief_at_source'),
        giftAid: valueOf('gift_aid_payments'),
        childBenefit: valueOf('child_benefit_received'),
        winterFuel: valueOf('winter_fuel_payment'),
        marriageAllowance: facts.marriageAllowance,
        scottish: facts.scottish,
        blindAllowance: facts.blindAllowance,
        residence: facts.residence,
        savingsTaxPaid: interest.tax,
        class4Exempt: business?.class4Exempt,
        class2Weeks: business?.class2Weeks,
        ...(studentLoan ? { studentLoan: { ...studentLoan, deducted: valueOf('student_loan_deducted'), postgraduateDeducted: valueOf('postgraduate_loan_deducted') } } : {}),
        taxPaid: sum(...TAX_PAID) + interest.tax + trusts.taxPaid + (business?.taxPaid ?? 0),
    };
}
