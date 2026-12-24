/**
 * The French tax household (Epic E58 — TGLA-378): how many shares it has (CGI, art. 194 and 195; brochure pratique,
 * p. 369), who its return covers, and which choices a person's age allows. Pure functions.
 */
import type { FrTaxProfile } from '../../../../types';
import { ageOn, PARTNER_ID, SELF_ID, type DependantCare, type DependantYear, type HouseholdMember, type HouseholdYear } from '../../household/household';
import type { HouseholdIssue, HouseholdSpec } from '../types';
import { resolveRegistryEntry } from '../../registry/loadRegistry';

/** Half a share, and the quarter each parent gets for a child in shared custody */
const HALF = 1 / 2;
const QUARTER = 1 / 4;

export interface FrShareFacts {
    /** Married or in a civil partnership, on one return */
    couple: boolean;
    /** Widowed with someone in charge: keeps the couple's shares */
    widowedWithDependants: boolean;
    /** Children in full charge and attached adults, disabled relatives included */
    exclusive: number;
    /** Children in shared custody */
    shared: number;
    disabledExclusive: number;
    disabledShared: number;
    /** Disabled people living in the household who are not its children (box R) */
    disabledOthers: number;
    /** Lives alone (box T) */
    livesAlone: boolean;
    /** Raised a child alone for five years (box L) */
    formerSingleParent: boolean;
    disabled: boolean;
    partnerDisabled: boolean;
}

export interface FrShares {
    shares: number;
    /** Shares the capped benefit is measured from: 1 or 2 */
    base: 1 | 2;
    /** Extra half shares under the ordinary cap (a quarter counts for half of one) */
    ordinaryHalves: number;
    /** Half shares of a lone parent's first child, under their own cap (which covers two halves) */
    loneParentHalves: number;
    /** Half shares given for a disability: they carry a complement when the cap applies */
    disabilityHalves: number;
    /** The half share of box L, under its own cap */
    formerLoneParent: boolean;
    /** Widowed with dependants: another complement when the cap applies */
    widowed: boolean;
}

/** Shares of children: a half for each of the first two, a whole one from the third; children in shared custody rank last. */
function childShares(exclusive: number, shared: number): number {
    let total = 0;
    for (let rank = 1; rank <= exclusive + shared; rank++) {
        const full = rank <= 2 ? HALF : 1;
        total += rank <= exclusive ? full : full / 2;
    }
    return total;
}

export function frShares(facts: FrShareFacts): FrShares {
    const exclusive = facts.exclusive + facts.disabledOthers;
    const hasDependants = exclusive + facts.shared > 0;
    const widowed = facts.widowedWithDependants && hasDependants;
    const alone = !facts.couple && !widowed;
    const children = childShares(exclusive, facts.shared);
    // Lone parent: a half share for the first child, or a quarter for each of the first two in shared custody
    const loneParent = alone && facts.livesAlone && hasDependants
        ? (exclusive > 0 ? HALF : QUARTER * Math.min(2, facts.shared))
        : 0;
    const dependantsDisabled = HALF * (facts.disabledExclusive + facts.disabledOthers) + QUARTER * facts.disabledShared;
    const ownDisabled = HALF * ((facts.disabled ? 1 : 0) + (facts.couple && facts.partnerDisabled ? 1 : 0));
    const disability = dependantsDisabled + ownDisabled;
    // A disability gives the half share first: box L would not add a second one
    const formerLoneParent = alone && !hasDependants && facts.formerSingleParent && !facts.disabled;
    const shares = (facts.couple || widowed ? 2 : 1) + children + loneParent + disability + (formerLoneParent ? HALF : 0);
    const base = facts.couple ? 2 : 1;
    // The lone parent's cap covers the two halves of the first child, or the four quarters of the first two
    const loneParentHalves = loneParent * 2 * 2;
    return {
        shares,
        base,
        ordinaryHalves: (shares - base) * 2 - loneParentHalves - (formerLoneParent ? 1 : 0),
        loneParentHalves,
        disabilityHalves: disability * 2,
        formerLoneParent,
        widowed,
    };
}

/** One return for the couple, unless they chose two for the year of the union (box B). */
function filesTogether(year: HouseholdYear): boolean {
    return (year.status === 'married' || year.status === 'civil_partnership') && !(year.separateReturns && year.unionDate);
}

const inCharge = (dependant: DependantYear): boolean => dependant.care === 'full' || dependant.care === 'shared' || dependant.care === 'attached';

/** The shares of a year's household; null for a student attached to their parents, who has none of their own. */
export function frSharesOf(members: readonly HouseholdMember[], year: HouseholdYear): FrShares | null {
    if (year.filing === 'attached') return null;
    const relation = new Map(members.map(member => [member.id, member.relation]));
    const counted = year.dependants.filter(inCharge);
    const others = counted.filter(dependant => relation.get(dependant.memberId) === 'other');
    const children = counted.filter(dependant => relation.get(dependant.memberId) !== 'other');
    const exclusive = children.filter(dependant => dependant.care !== 'shared');
    const shared = children.filter(dependant => dependant.care === 'shared');
    return frShares({
        couple: filesTogether(year),
        widowedWithDependants: year.status === 'widowed' && counted.length > 0,
        exclusive: exclusive.length,
        shared: shared.length,
        disabledExclusive: exclusive.filter(dependant => dependant.disabled).length,
        disabledShared: shared.filter(dependant => dependant.disabled).length,
        disabledOthers: others.length,
        livesAlone: Boolean(year.livesAlone),
        formerSingleParent: Boolean(year.livesAlone && year.raisedChildAlone),
        disabled: Boolean(year.disabled),
        partnerDisabled: Boolean(year.partnerDisabled),
    });
}

/** Everyone whose income and accounts go on the user's return. */
export function frReturnMembers(year: HouseholdYear): string[] {
    return [
        SELF_ID,
        ...(filesTogether(year) ? [PARTNER_ID] : []),
        ...year.dependants.filter(dependant => dependant.care !== 'supported').map(dependant => dependant.memberId),
    ];
}

interface YouthRules {
    attachmentBeforeAge: { value: number };
    studentAttachmentBeforeAge: { value: number };
}

/** The age that decides is the one on 1 January of the income year. */
const ageAtStart = (birthDate: string, taxYear: string): number => ageOn(birthDate, `${taxYear}-01-01`);
const ADULT_AGE = 18;

/** An adult child can be attached: under 21, under 25 while studying, at any age when disabled. */
export function canBeAttached(birthDate: string, facts: { studying: boolean; disabled: boolean }, taxYear: string, youth: YouthRules): boolean {
    const age = ageAtStart(birthDate, taxYear);
    return facts.disabled || age < youth.attachmentBeforeAge.value || (facts.studying && age < youth.studentAttachmentBeforeAge.value);
}

/** How a person may count in the year's return, from their age. Without a birth date nothing is ruled out. */
export function frDependantCares(member: HouseholdMember, facts: { studying: boolean; disabled: boolean }, taxYear: string, youth: YouthRules): DependantCare[] {
    if (member.relation === 'other') return facts.disabled ? ['full', 'supported'] : ['supported'];
    if (!member.birthDate) return ['full', 'shared', 'attached', 'attached_family', 'supported'];
    const reachesMajority = ageOn(member.birthDate, `${taxYear}-12-31`) >= ADULT_AGE;
    if (ageAtStart(member.birthDate, taxYear) < ADULT_AGE) return reachesMajority ? ['full', 'shared', 'supported'] : ['full', 'shared'];
    return [
        ...(facts.disabled ? ['full' as const] : []),
        ...(canBeAttached(member.birthDate, facts, taxYear, youth) ? ['attached' as const, 'attached_family' as const] : []),
        'supported',
    ];
}

/** What does not hold together in a year's household, often one carried over from the year before. */
export function frHouseholdIssues(members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string, youth: YouthRules): HouseholdIssue[] {
    const issues: HouseholdIssue[] = [];
    const couple = year.status === 'married' || year.status === 'civil_partnership';
    if (couple && !members.some(member => member.relation === 'partner')) issues.push({ key: 'partnerMissing' });
    for (const dependant of year.dependants) {
        const member = members.find(item => item.id === dependant.memberId);
        if (!member) continue;
        if (!member.birthDate) issues.push({ key: 'birthDateMissing', memberId: member.id });
        else if (!frDependantCares(member, { studying: Boolean(dependant.studying), disabled: Boolean(dependant.disabled) }, taxYear, youth).includes(dependant.care)) {
            issues.push({ key: 'careNotAllowed', memberId: member.id });
        }
    }
    return issues;
}

/** The profile the year's calculation uses: the shares of the household replace the number typed by hand. */
export function withFrHousehold(profile: FrTaxProfile, members: readonly HouseholdMember[], year: HouseholdYear): FrTaxProfile {
    const shares = frSharesOf(members, year);
    return {
        ...profile,
        familyStatus: year.status === 'civil_partnership' ? 'pacs' : year.status,
        ...(shares ? { fiscalShares: shares.shares } : {}),
    };
}

function youthRules(taxYear: string): YouthRules {
    const youth = resolveRegistryEntry('FR', taxYear)?.entry.params.youth;
    if (!youth) throw new Error(`No French tax rules for ${taxYear}`);
    return youth;
}

export const frHousehold: HouseholdSpec<FrTaxProfile> = {
    questions: ['separateReturns', 'livesAlone', 'raisedChildAlone', 'disabled', 'studying', 'filing', 'schooling', 'support'],
    applyTo: withFrHousehold,
    returnMembers: frReturnMembers,
    cares: (member, facts, taxYear) => frDependantCares(member, facts, taxYear, youthRules(taxYear)),
    issues: (members, year, taxYear) => frHouseholdIssues(members, year, taxYear, youthRules(taxYear)),
    shares: (members, year) => frSharesOf(members, year)?.shares ?? null,
};
