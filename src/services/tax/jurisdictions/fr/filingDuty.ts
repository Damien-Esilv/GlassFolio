/**
 * Who files a return of their own (Epic E58 — TGLA-379; service-public F369 and F3085): a minor is on their parents'
 * one, a young adult chooses, anyone else files, even without income. For a couple, one of the two meeting the condition
 * is enough (Epic E59 — TGLA-389; brochure pratique 2026, p. 84). Pure functions.
 */
import { ageOn, isUnion, partnerIdOf, type HouseholdMember, type HouseholdYear } from '../../household/household';

const ADULT_AGE = 18;

/** `tax:prepare.duty.<status>` */
export type FilingStatus = 'minor' | 'choiceAtMajority' | 'choice' | 'choiceStudent' | 'choiceCouple' | 'required' | 'attached' | 'attachmentNotAllowed' | 'unknown';

export interface FilingDuty {
    status: FilingStatus;
    /** Being attached to the parents' return is still open to them */
    attachable: boolean;
}

interface PersonFacts {
    birthDate?: string;
    studying: boolean;
    disabled: boolean;
}

export interface FilingFacts extends PersonFacts {
    filing: 'own' | 'attached';
    /** Their spouse or civil partner */
    partner?: PersonFacts;
}

export function filingFactsOf(members: readonly HouseholdMember[], year: HouseholdYear): FilingFacts {
    const birthDate = members.find(({ id }) => id === partnerIdOf(year))?.birthDate;
    return {
        ...(year.birthDate ? { birthDate: year.birthDate } : {}), studying: Boolean(year.studying), disabled: Boolean(year.disabled), filing: year.filing,
        ...(isUnion(year.status) ? { partner: { ...(birthDate ? { birthDate } : {}), studying: Boolean(year.partnerStudying), disabled: Boolean(year.partnerDisabled) } } : {}),
    };
}

/** Ages until which an adult child may be attached, from the registry */
export interface YouthRules {
    attachmentBeforeAge: { value: number };
    studentAttachmentBeforeAge: { value: number };
}

export function frFilingDuty(facts: FilingFacts, taxYear: string, youth: YouthRules): FilingDuty {
    const status = facts.partner ? coupleStatus([facts, facts.partner], taxYear, youth) : ownStatus(facts, taxYear, youth);
    const attachable = status !== 'required' && status !== 'unknown';
    if (facts.filing === 'attached' && status !== 'minor') {
        return { status: status === 'required' ? 'attachmentNotAllowed' : 'attached', attachable };
    }
    return { status, attachable };
}

function coupleStatus(people: readonly PersonFacts[], taxYear: string, youth: YouthRules): FilingStatus {
    const each = people.map(person => ownStatus(person, taxYear, youth));
    if (each.some(status => status !== 'required' && status !== 'unknown')) return 'choiceCouple';
    return each.includes('required') ? 'required' : 'unknown';
}

function ownStatus({ birthDate, studying, disabled }: PersonFacts, taxYear: string, youth: YouthRules): FilingStatus {
    if (!birthDate) return 'unknown';
    if (ageOn(birthDate, `${taxYear}-12-31`) < ADULT_AGE) return 'minor';
    const age = ageOn(birthDate, `${taxYear}-01-01`);
    if (age < ADULT_AGE) return 'choiceAtMajority';
    if (age < youth.attachmentBeforeAge.value || disabled) return 'choice';
    return studying && age < youth.studentAttachmentBeforeAge.value ? 'choiceStudent' : 'required';
}
