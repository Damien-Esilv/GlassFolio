import { describe, expect, it } from 'vitest';
import { frEarnedIncome } from '../../../../../src/services/tax/jurisdictions/fr/earnedIncome';
import { frFilingDuty } from '../../../../../src/services/tax/jurisdictions/fr/filingDuty';
import { summarizeEarnedIncome, type EarnedIncomeKind, type EarnedIncomeNature } from '../../../../../src/services/tax/engine/earnedIncome';
import { getRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';

const params = getRegistryEntry('FR', '2025')!.params;
interface Entry { kind?: EarnedIncomeKind; nature?: EarnedIncomeNature; amount: number; memberId?: string }
const income = (entries: Entry[], births: Record<string, string> = { self: '2003-04-01' }, costs: Record<string, number> = {}): ReturnType<typeof frEarnedIncome> =>
    frEarnedIncome(summarizeEarnedIncome(entries.map(entry => ({ kind: 'salary' as const, source: 'manual' as const, ...entry })), costs), params.earnedIncome, { youth: params.youth, taxYear: '2025', birthDates: births });

describe('student, apprentice and intern income (income of 2025)', () => {
    it('exempts a student job up to the yearly limit, before the 10% deduction', () => {
        const result = income([{ nature: 'student_job', amount: 9000 }]);
        expect(result.people[0]).toMatchObject({ gross: 9000, exemptStudentJob: 5405, salaries: 3595, salaryDeduction: 509 });
        expect(result.taxable).toBe(3086);
    });

    it('counts every employer of the year together', () => {
        const result = income([{ nature: 'student_job', amount: 3000 }, { nature: 'student_job', amount: 4000 }]);
        expect(result.salaries).toBe(1595);
    });

    it('is reserved to those born 25 years before the income year at the earliest', () => {
        expect(income([{ nature: 'student_job', amount: 9000 }], { self: '2000-01-01' }).salaries).toBe(3595);
        const older = income([{ nature: 'student_job', amount: 9000 }], { self: '1999-12-31' });
        expect(older.salaries).toBe(9000);
        expect(older.issues).toEqual([{ key: 'studentTooOld', memberId: 'self' }]);
    });

    it('applies the exemption but asks for the birth date when it is unknown', () => {
        const result = income([{ nature: 'student_job', amount: 9000 }], {});
        expect(result.salaries).toBe(3595);
        expect(result.issues).toEqual([{ key: 'studentAgeUnknown', memberId: 'self' }]);
    });

    it('exempts an apprentice up to a year of minimum wage, at any age', () => {
        expect(income([{ nature: 'apprenticeship', amount: 22000 }], { self: '1990-01-01' }).salaries).toBe(378);
        expect(income([{ nature: 'apprenticeship', amount: 15000 }]).salaries).toBe(0);
    });

    it('shares one limit between apprenticeship and internship, as a precaution, and says so', () => {
        const result = income([{ nature: 'apprenticeship', amount: 20000 }, { nature: 'internship', amount: 4000 }]);
        expect(result.salaries).toBe(2378);
        expect(result.issues).toEqual([{ key: 'trainingLimitShared', memberId: 'self' }]);
    });

    it('adds the student job limit to the internship one', () => {
        expect(income([{ nature: 'student_job', amount: 5405 }, { nature: 'internship', amount: 4000 }]).salaries).toBe(0);
    });
});

describe('each person of the household', () => {
    it('gets their own deduction, their own costs and their own boxes', () => {
        const result = income([{ amount: 30000 }, { amount: 20000, memberId: 'partner' }], {}, { partner: 5000 });
        expect(result.people.map(person => [person.memberId, person.salaryDeduction])).toEqual([['self', 3000], ['partner', 5000]]);
        expect(result.taxable).toBe(42000);
    });

    it('gives the pension allowance its floor per person and its ceiling per household', () => {
        const result = income([{ kind: 'pension', amount: 40000 }, { kind: 'pension', amount: 40000, memberId: 'partner' }]);
        expect(result.pensionAllowance).toBe(4439);
        const small = income([{ kind: 'pension', amount: 2000 }, { kind: 'pension', nature: 'disability', amount: 2000, memberId: 'partner' }]);
        expect(small.pensionAllowance).toBe(908);
        expect(small.people[1]).toMatchObject({ disabilityPensions: 2000, pensions: 0 });
    });

    it('keeps support received apart, with the same allowance as a pension', () => {
        const result = income([{ kind: 'pension', nature: 'support', amount: 6855 }]);
        expect(result.people[0]).toMatchObject({ supportReceived: 6855, pensions: 0 });
        expect(result.taxable).toBe(6169.5);
    });
});

describe('who files a return', () => {
    const duty = (birthDate: string | undefined, facts: { studying?: boolean; disabled?: boolean; filing?: 'own' | 'attached' } = {}): string =>
        frFilingDuty({ birthDate, studying: false, disabled: false, filing: 'own', ...facts }, '2025', params.youth).status;

    it.each([
        ['still a minor on 31 December', '2008-06-01', {}, 'minor'],
        ['18 during the year', '2007-06-01', {}, 'choiceAtMajority'],
        ['under 21', '2005-06-01', {}, 'choice'],
        ['a student under 25', '2001-06-01', { studying: true }, 'choiceStudent'],
        ['under 25 but no longer studying', '2001-06-01', {}, 'required'],
        ['25 or older', '1999-06-01', { studying: true }, 'required'],
        ['attached to their parents', '2005-06-01', { filing: 'attached' as const }, 'attached'],
        ['attached although too old', '1999-06-01', { filing: 'attached' as const }, 'attachmentNotAllowed'],
        ['of unknown age', undefined, {}, 'unknown'],
    ])('%s', (_name, birthDate, facts, expected) => {
        expect(duty(birthDate, facts)).toBe(expected);
    });
});
