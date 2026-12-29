/**
 * French earned income before the barème (TGLA-374, TGLA-379), person by person: salaries and unemployment benefits,
 * less what a student or an apprentice does not declare, then the flat deduction for professional costs or the actual
 * costs when entered (CGI, art. 83, 3°); pensions and support received less their allowance (CGI, art. 158, 5-a),
 * whose floor is personal and whose ceiling is the household's. Every rate and limit comes from the registry.
 */
import type { CalcStep } from '../../engine/report';
import type { EarnedIncomeYear } from '../../engine/earnedIncome';
import type { FrParams } from '../../registry/schema';
import { frStudentExemption, type EarnedIncomeIssue } from './studentIncome';

/** One person's income, as declared (before any deduction), and what is taken off it. */
export interface FrPersonIncome {
    memberId: string;
    /** Salaries before the exemptions: what the pre-filled return is likely to show */
    gross: number;
    exemptStudentJob: number;
    exemptTraining: number;
    /** 1AJ and the like: salaries to declare */
    salaries: number;
    unemployment: number;
    pensions: number;
    disabilityPensions: number;
    supportReceived: number;
    other: number;
    salaryDeduction: number;
    /** Actual costs claimed (1AK and the like), when they replace the flat deduction */
    actualExpenses?: number;
    taxWithheld: number;
}

export interface FrEarnedIncome {
    people: FrPersonIncome[];
    /** Household totals, as declared */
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
    issues: EarnedIncomeIssue[];
}

/** What the exemptions of a student or an apprentice depend on. */
export interface FrYouthContext {
    youth: FrParams['youth'];
    taxYear: string;
    birthDates: Readonly<Record<string, string>>;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A flat rate with a floor and a ceiling; the floor never exceeds the income itself. */
function bounded(base: number, rate: number, minimum: number, maximum: number): number {
    if (base <= 0) return 0;
    return Math.min(Math.max(base * rate, Math.min(minimum, base)), maximum);
}

export function frEarnedIncome(income: EarnedIncomeYear, params: FrParams['earnedIncome'], context: FrYouthContext): FrEarnedIncome {
    const steps: CalcStep[] = [];
    const issues: EarnedIncomeIssue[] = [];
    let pensionAllowance = 0;
    const people = income.people.map((person): FrPersonIncome => {
        const exemption = frStudentExemption(person, context.youth, context.birthDates[person.memberId], context.taxYear);
        issues.push(...exemption.issues);
        const gross = round2(person.byKind.salary);
        const salaries = round2(gross - exemption.studentJob - exemption.training);
        const unemployment = round2(person.byKind.unemployment);
        const disabilityPensions = round2(person.byNature.disability);
        const supportReceived = round2(person.byNature.support);
        const allPensions = round2(person.byKind.pension);
        const salaryBase = salaries + unemployment;
        const actual = person.actualExpenses;
        const salaryDeduction = round2(actual !== undefined
            ? Math.min(actual, salaryBase)
            : bounded(salaryBase, params.salaryDeductionRate.value, params.salaryDeductionMinimum.value, params.salaryDeductionMaximum.value));
        if (exemption.studentJob > 0) steps.push({ key: 'frStudentExemption', params: { salaries: gross, exempt: exemption.studentJob, limit: context.youth.studentJobExemption.value, declared: salaries } });
        if (exemption.training > 0) steps.push({ key: 'frTrainingExemption', params: { salaries: gross, exempt: exemption.training, limit: context.youth.apprenticeExemption.value, declared: salaries } });
        if (salaryBase > 0) {
            steps.push(actual !== undefined
                ? { key: 'frSalaryActualCosts', params: { salaries: round2(salaryBase), costs: salaryDeduction } }
                : { key: 'frSalaryDeduction', params: { salaries: round2(salaryBase), rate: params.salaryDeductionRate.value, minimum: params.salaryDeductionMinimum.value, maximum: params.salaryDeductionMaximum.value, deduction: salaryDeduction } });
        }
        pensionAllowance += bounded(allPensions, params.pensionAllowanceRate.value, params.pensionAllowanceMinimum.value, Number.POSITIVE_INFINITY);
        return {
            memberId: person.memberId,
            gross,
            exemptStudentJob: exemption.studentJob,
            exemptTraining: exemption.training,
            salaries,
            unemployment,
            pensions: round2(allPensions - disabilityPensions - supportReceived),
            disabilityPensions,
            supportReceived,
            other: round2(person.byKind.other),
            salaryDeduction,
            ...(actual !== undefined ? { actualExpenses: salaryDeduction } : {}),
            taxWithheld: round2(person.taxWithheld),
        };
    });
    pensionAllowance = round2(Math.min(pensionAllowance, params.pensionAllowanceMaximum.value));
    const sum = (pick: (person: FrPersonIncome) => number): number => round2(people.reduce((total, person) => total + pick(person), 0));
    const salaries = sum(person => person.salaries);
    const unemployment = sum(person => person.unemployment);
    const pensions = sum(person => person.pensions + person.disabilityPensions + person.supportReceived);
    const other = sum(person => person.other);
    const salaryDeduction = sum(person => person.salaryDeduction);
    const taxable = round2(Math.max(0, salaries + unemployment - salaryDeduction + pensions - pensionAllowance + other));
    if (pensions > 0) {
        steps.push({ key: 'frPensionAllowance', params: { pensions, rate: params.pensionAllowanceRate.value, minimum: params.pensionAllowanceMinimum.value, maximum: params.pensionAllowanceMaximum.value, allowance: pensionAllowance } });
    }
    steps.push({ key: 'frEarnedTaxable', params: { taxable } });
    return { people, salaries, unemployment, pensions, other, salaryDeduction, pensionAllowance, taxable, steps, issues };
}
