/**
 * What a student, an apprentice or an intern does not have to declare (Epic E58 — TGLA-379): CGI, art. 81, 36° (jobs
 * held while studying) and art. 81 bis (apprentices, interns). Each limit is a yearly one, for one person, every
 * employer together, taken before the deduction for professional costs. Pure functions; amounts from the registry.
 */
import type { PersonEarnedIncome } from '../../engine/earnedIncome';
import type { FrParams } from '../../registry/schema';

/** `tax:earnedIncome.issues.<key>` */
export interface EarnedIncomeIssue {
    key: 'studentTooOld' | 'studentAgeUnknown' | 'trainingLimitShared';
    memberId: string;
}

export interface StudentExemption {
    studentJob: number;
    /** Apprenticeship and internship: one limit for both, for want of an official answer on adding them up */
    training: number;
    issues: EarnedIncomeIssue[];
}

export function frStudentExemption(person: PersonEarnedIncome, rules: FrParams['youth'], birthDate: string | undefined, taxYear: string): StudentExemption {
    const issues: EarnedIncomeIssue[] = [];
    const { student_job: studentJob, apprenticeship, internship } = person.byNature;
    // "Born on or after 1 January" of the income year less the maximum age: the return asks for the year of birth
    const youngEnough = !birthDate || Number(birthDate.slice(0, 4)) >= Number(taxYear) - rules.studentMaximumAge.value;
    if (studentJob > 0 && !birthDate) issues.push({ key: 'studentAgeUnknown', memberId: person.memberId });
    if (studentJob > 0 && !youngEnough) issues.push({ key: 'studentTooOld', memberId: person.memberId });
    if (apprenticeship > 0 && internship > 0 && apprenticeship + internship > rules.apprenticeExemption.value) {
        issues.push({ key: 'trainingLimitShared', memberId: person.memberId });
    }
    return {
        studentJob: youngEnough ? Math.min(studentJob, rules.studentJobExemption.value) : 0,
        training: Math.min(apprenticeship + internship, rules.apprenticeExemption.value),
        issues,
    };
}
