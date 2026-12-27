/**
 * The French tax household (Epic E58 — TGLA-378): how many shares it has (CGI, art. 194 and 195; brochure pratique,
 * p. 369), who its return covers, and which choices a person's age allows. Pure functions.
 */
import type { FrTaxProfile } from '../../../../types';
import {
    ageOn, claimOf, hasPartner, isUnion, jointIdOf, livesAlone, livesTogether, partnerDied, partnerIdOf, SELF_ID,
    type DependantCare, type DependantYear, type HouseholdMember, type HouseholdYear,
} from '../../household/household';
import type { HouseholdIssue, HouseholdSpec, ReturnPlan } from '../types';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import { taxYearWindow } from '../../core/taxYear';
import { filingFactsOf, frFilingDuty, type YouthRules } from './filingDuty';

/** Half a share, and the quarter each parent gets for a child in shared custody */
const HALF = 1 / 2;
const QUARTER = 1 / 4;

export interface FrShareFacts {
    /** Married or in a civil partnership, on one return */
    couple: boolean;
    /** Files alone after their spouse's death in the year: as many shares as the couple */
    survivor: boolean;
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
    /** Over 74 with a veteran's card or a war pension, or widowed of someone who had one (box W); one of a couple (box S) */
    veteran?: boolean;
    /** Has a war widow's or widower's pension (box G) */
    warWidow?: boolean;
}

export interface FrShares {
    shares: number;
    /** Shares the capped benefit is measured from: 1 or 2 */
    base: 1 | 2;
    /** Extra half shares under the ordinary cap (a quarter counts for half of one) */
    ordinaryHalves: number;
    /** Half shares of a lone parent's first child, under their own cap (which covers two halves) */
    loneParentHalves: number;
    /** Half shares given for a disability, or to a veteran or a war widow: they carry a complement when the cap applies */
    disabilityHalves: number;
    /** The half share of box L, under its own cap */
    formerLoneParent: boolean;
    /** Widowed with dependants: another complement when the cap applies */
    widowed: boolean;
    /** The year of a spouse's death: the couple's shares, but the allowances of one person */
    survivor: boolean;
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
    const couple = facts.couple || facts.survivor;
    const widowed = !couple && facts.widowedWithDependants && hasDependants;
    const alone = !couple && !widowed;
    const children = childShares(exclusive, facts.shared);
    // Lone parent: a half share for the first child, or a quarter for each of the first two in shared custody
    const loneParent = alone && facts.livesAlone && hasDependants
        ? (exclusive > 0 ? HALF : QUARTER * Math.min(2, facts.shared))
        : 0;
    const dependantsDisabled = HALF * (facts.disabledExclusive + facts.disabledOthers) + QUARTER * facts.disabledShared;
    const ownDisabled = HALF * ((facts.disabled ? 1 : 0) + (couple && facts.partnerDisabled ? 1 : 0));
    // One half share at most, never on top of a disability; a person alone loses it with someone in charge (CGI, art. 195, 1 and 6)
    const veteran = ownDisabled === 0 && (couple ? facts.veteran : (facts.veteran || facts.warWidow) && !hasDependants) ? HALF : 0;
    const disability = dependantsDisabled + ownDisabled + veteran;
    // That half share comes first: box L would not add a second one
    const formerLoneParent = alone && !hasDependants && facts.formerSingleParent && ownDisabled + veteran === 0;
    const shares = (couple || widowed ? 2 : 1) + children + loneParent + disability + (formerLoneParent ? HALF : 0);
    const base = couple ? 2 : 1;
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
        survivor: facts.survivor,
    };
}

/** One return for the couple, unless they chose two for the year of the union (box B): not open to a couple attached to parents. */
export function filesTogether(year: HouseholdYear): boolean {
    return isUnion(year.status) && !(year.separateReturns && year.unionDate && year.filing !== 'attached');
}

/** Two people of one home, each with a return: a couple without a union, or the year of one filed apart. */
export const filesApart = (year: HouseholdYear): boolean => livesTogether(year) || (isUnion(year.status) && !filesTogether(year));

/** The people one of the two returns counts; from then on they are simply that person's. */
function claimedBy(year: HouseholdYear, who: 'self' | 'partner'): DependantYear[] {
    if (!filesApart(year)) return year.dependants;
    return year.dependants.flatMap(({ childOf: _childOf, ...dependant }) => {
        const claim = claimOf({ claimedBy: dependant.claimedBy, childOf: _childOf });
        if (claim !== 'shared') return claim === who ? [{ ...dependant, claimedBy: 'self' as const }] : [];
        return [{ ...dependant, care: dependant.care === 'full' ? 'shared' as const : dependant.care, claimedBy: 'self' as const }];
    });
}

const inCharge = (dependant: DependantYear): boolean => dependant.care === 'full' || dependant.care === 'shared' || dependant.care === 'attached';

/** Age at the end of the year from which a veteran's card gives a half share */
const VETERAN_AGE = 74;

/** Whether a half share comes from a veteran's card or a war pension, theirs or their partner's: without a birth date, no. */
export function countsAsVeteran(members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string): boolean {
    const oldEnough = (birthDate?: string): boolean => birthDate !== undefined && ageOn(birthDate, `${taxYear}-12-31`) >= VETERAN_AGE;
    const partner = filesTogether(year) || partnerDied(year) ? members.find(member => member.id === partnerIdOf(year)) : undefined;
    return (Boolean(year.veteran) && oldEnough(year.birthDate)) || (Boolean(year.partnerVeteran) && oldEnough(partner?.birthDate));
}

/** The shares of a year's household; null for a student attached to their parents, who has none of their own. */
export function frSharesOf(members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string): FrShares | null {
    if (year.filing === 'attached') return null;
    const relation = new Map(members.map(member => [member.id, member.relation]));
    const counted = claimedBy(year, 'self').filter(inCharge);
    const others = counted.filter(dependant => relation.get(dependant.memberId) === 'other');
    const children = counted.filter(dependant => relation.get(dependant.memberId) !== 'other');
    const exclusive = children.filter(dependant => dependant.care !== 'shared');
    const shared = children.filter(dependant => dependant.care === 'shared');
    return frShares({
        couple: filesTogether(year),
        survivor: partnerDied(year),
        widowedWithDependants: year.status === 'widowed' && counted.length > 0,
        exclusive: exclusive.length,
        shared: shared.length,
        disabledExclusive: exclusive.filter(dependant => dependant.disabled).length,
        disabledShared: shared.filter(dependant => dependant.disabled).length,
        disabledOthers: others.length,
        livesAlone: livesAlone(year),
        formerSingleParent: livesAlone(year) && Boolean(year.raisedChildAlone),
        disabled: Boolean(year.disabled),
        partnerDisabled: Boolean(year.partnerDisabled),
        veteran: countsAsVeteran(members, year, taxYear),
        warWidow: Boolean(year.warWidow),
    });
}

const onReturn = (dependants: readonly DependantYear[]): string[] =>
    dependants.filter(({ care }) => care !== 'supported' && care !== 'other_parent').map(({ memberId }) => memberId);

/** Everyone whose income and accounts go on the user's return, or on one of the two of a year with a death. */
export function frReturnMembers(year: HouseholdYear): string[] {
    return [SELF_ID, ...(filesTogether(year) || partnerDied(year) ? [partnerIdOf(year)] : []), ...onReturn(claimedBy(year, 'self'))];
}

const nextDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 24 * 3600 * 1000).toISOString().slice(0, 10);

/** Death of a spouse (brochure pratique 2026, p. 77): the couple until that day, then the survivor. */
function returnsOfDeath(year: HouseholdYear, deathDate: string, taxYear: string): ReturnPlan[] {
    const window = taxYearWindow('FR', taxYear);
    if (!window) return [];
    const partnerId = partnerIdOf(year);
    // An attached adult goes on one of the two returns only; schooling on the one that ends the year
    const minors = year.dependants.filter(({ care }) => care !== 'attached' && care !== 'attached_family').map(({ schooling: _schooling, ...dependant }) => dependant);
    const adults = year.dependants.filter(({ care }) => care === 'attached' || care === 'attached_family').map(({ memberId }) => memberId);
    const before: ReturnPlan = {
        id: 'before', main: SELF_ID, members: [SELF_ID, partnerId, ...onReturn(minors)], period: { start: window.start, end: deathDate, whole: [partnerId] },
        household: { ...year, status: year.lastUnion ?? 'married', dependants: minors },
    };
    if (deathDate >= window.end) return [before];
    return [before, { id: 'after', main: SELF_ID, members: [SELF_ID, jointIdOf(partnerId), ...onReturn(year.dependants)], period: { start: nextDay(deathDate), end: window.end, whole: adults }, household: year }];
}

/** The returns of a year: one, or two when a couple files apart or when one of them died. */
export function frReturns(members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string): ReturnPlan[] {
    if (partnerDied(year) && year.deathDate) return returnsOfDeath(year, year.deathDate, taxYear);
    const own: ReturnPlan = { id: 'own', main: SELF_ID, members: frReturnMembers(year), household: { ...year, dependants: claimedBy(year, 'self') } };
    const partnerId = partnerIdOf(year);
    const partner = members.find(member => member.id === partnerId);
    if (!filesApart(year) || !partner) return [own];
    const {
        partnerId: _partnerId, partnerStatus, partnerDisabled, partnerStudying, partnerVeteran, veteran: _veteran, warWidow: _warWidow, disabled: _disabled, studying: _studying, birthDate: _birthDate,
        livesAlone: _livesAlone, raisedChildAlone: _raisedChildAlone, parents: _parents, ...common
    } = year;
    const dependants = claimedBy(year, 'partner');
    // A child of both whose charge is shared is read once: their income stays on the user's return
    const theirs = dependants.filter(({ memberId }) => !own.members.includes(memberId));
    return [own, {
        id: 'partner', main: partnerId, members: [partnerId, ...onReturn(theirs)],
        household: {
            ...common, filing: 'own', status: isUnion(year.status) ? year.status : partnerStatus ?? 'single', dependants,
            ...(partnerDisabled ? { disabled: true } : {}), ...(partnerStudying ? { studying: true } : {}),
            ...(partnerVeteran ? { veteran: true } : {}), ...(partner.birthDate ? { birthDate: partner.birthDate } : {}),
        },
    }];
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
    if (!member.birthDate) return ['full', 'shared', 'other_parent', 'attached', 'attached_family', 'supported'];
    const reachesMajority = ageOn(member.birthDate, `${taxYear}-12-31`) >= ADULT_AGE;
    if (ageAtStart(member.birthDate, taxYear) < ADULT_AGE) return reachesMajority ? ['full', 'shared', 'other_parent', 'supported'] : ['full', 'shared', 'other_parent'];
    return [
        ...(facts.disabled ? ['full' as const] : []),
        ...(canBeAttached(member.birthDate, facts, taxYear, youth) ? ['attached' as const, 'attached_family' as const] : []),
        'supported',
    ];
}

/** What does not hold together in a year's household, often one carried over from the year before. */
export function frHouseholdIssues(members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string, youth: YouthRules): HouseholdIssue[] {
    const issues: HouseholdIssue[] = [];
    if (hasPartner(year) && !members.some(member => member.id === partnerIdOf(year))) issues.push({ key: 'partnerMissing' });
    if ((year.veteran || year.partnerVeteran) && !countsAsVeteran(members, year, taxYear)) issues.push({ key: 'veteranAge' });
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
export function withFrHousehold(profile: FrTaxProfile, members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string): FrTaxProfile {
    const shares = frSharesOf(members, year, taxYear);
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

/** Whether the user, with their spouse, may be on their parents' return. Not offered the year of a death, which has two. */
export function frAttachable(members: readonly HouseholdMember[], year: HouseholdYear, taxYear: string, youth: YouthRules): boolean {
    const duty = frFilingDuty(filingFactsOf(members, year), taxYear, youth);
    return duty.attachable && duty.status !== 'minor' && !partnerDied(year);
}

export const frHousehold: HouseholdSpec<FrTaxProfile> = {
    questions: ['separateReturns', 'livesAlone', 'raisedChildAlone', 'disabled', 'studying', 'filing', 'schooling', 'support', 'separation', 'death', 'veteran'],
    applyTo: withFrHousehold,
    returnMembers: frReturnMembers,
    returns: frReturns,
    attachable: (members, year, taxYear) => frAttachable(members, year, taxYear, youthRules(taxYear)),
    cares: (member, facts, taxYear) => frDependantCares(member, facts, taxYear, youthRules(taxYear)),
    issues: (members, year, taxYear) => frHouseholdIssues(members, year, taxYear, youthRules(taxYear)),
    shares: (members, year, taxYear) => frSharesOf(members, year, taxYear)?.shares ?? null,
};
