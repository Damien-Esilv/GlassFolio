/**
 * French earned income before the barème (TGLA-374): salaries and unemployment benefits less the flat deduction for
 * professional costs, or the actual costs when entered (CGI, art. 83, 3°); pensions less their allowance (CGI,
 * art. 158, 5-a). Every rate and limit comes from the registry. One earner until the household is known (E58).
 */
import type { CalcStep } from '../../engine/report';
import type { EarnedIncomeYear } from '../../engine/earnedIncome';
import type { FrParams } from '../../registry/schema';

export interface FrEarnedIncome {
    /** 1AJ: salaries; 1AP: unemployment benefits; 1AS: pensions (as declared, before any deduction) */
    salaries: number;
    unemployment: number;
    pensions: number;
    other: number;
    /** Flat deduction or actual costs taken from salaries and benefits */
    salaryDeduction: number;
    pensionAllowance: number;
    /** What the barème taxes from this income */
    taxable: number;
    steps: CalcStep[];
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A flat rate with a floor and a ceiling; the floor never exceeds the income itself. */
function bounded(base: number, rate: number, minimum: number, maximum: number): number {
    if (base <= 0) return 0;
    return Math.min(Math.max(base * rate, Math.min(minimum, base)), maximum);
}

export function frEarnedIncome(income: EarnedIncomeYear, params: FrParams['earnedIncome']): FrEarnedIncome {
    const salaries = round2(income.byKind.salary);
    const unemployment = round2(income.byKind.unemployment);
    const pensions = round2(income.byKind.pension);
    const other = round2(income.byKind.other);
    const salaryBase = salaries + unemployment;
    const actual = income.actualExpenses;
    const salaryDeduction = round2(actual !== undefined
        ? Math.min(actual, salaryBase)
        : bounded(salaryBase, params.salaryDeductionRate.value, params.salaryDeductionMinimum.value, params.salaryDeductionMaximum.value));
    const pensionAllowance = round2(bounded(pensions, params.pensionAllowanceRate.value, params.pensionAllowanceMinimum.value, params.pensionAllowanceMaximum.value));
    const taxable = round2(Math.max(0, salaryBase - salaryDeduction + pensions - pensionAllowance + other));

    const steps: CalcStep[] = [];
    if (salaryBase > 0) {
        steps.push(actual !== undefined
            ? { key: 'frSalaryActualCosts', params: { salaries: round2(salaryBase), costs: salaryDeduction } }
            : { key: 'frSalaryDeduction', params: { salaries: round2(salaryBase), rate: params.salaryDeductionRate.value, minimum: params.salaryDeductionMinimum.value, maximum: params.salaryDeductionMaximum.value, deduction: salaryDeduction } });
    }
    if (pensions > 0) {
        steps.push({ key: 'frPensionAllowance', params: { pensions, rate: params.pensionAllowanceRate.value, minimum: params.pensionAllowanceMinimum.value, maximum: params.pensionAllowanceMaximum.value, allowance: pensionAllowance } });
    }
    steps.push({ key: 'frEarnedTaxable', params: { taxable } });
    return { salaries, unemployment, pensions, other, salaryDeduction, pensionAllowance, taxable, steps };
}
