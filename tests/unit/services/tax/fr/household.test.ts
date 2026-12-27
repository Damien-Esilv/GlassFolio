import { describe, expect, it } from 'vitest';
import { frDependantCares, frHouseholdIssues, frReturnMembers, frReturns, frShares, frSharesOf } from '../../../../../src/services/tax/jurisdictions/fr/household';
import { emptyHouseholdYear, type HouseholdMember, type HouseholdYear } from '../../../../../src/services/tax/household/household';
import { getRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';

const youth = getRegistryEntry('FR', '2025')!.params.youth;
const none = { couple: false, survivor: false, widowedWithDependants: false, exclusive: 0, shared: 0, disabledExclusive: 0, disabledShared: 0, disabledOthers: 0, livesAlone: false, formerSingleParent: false, disabled: false, partnerDisabled: false };
const parts = (facts: Partial<typeof none>): number => frShares({ ...none, ...facts }).shares;

describe('French shares (brochure pratique 2026, p. 369)', () => {
    it.each([
        ['single', {}, 1],
        ['couple', { couple: true }, 2],
        ['couple, one child', { couple: true, exclusive: 1 }, 2.5],
        ['couple, two children', { couple: true, exclusive: 2 }, 3],
        ['couple, three children', { couple: true, exclusive: 3 }, 4],
        ['couple, four children', { couple: true, exclusive: 4 }, 5],
        ['unmarried parent living with a partner, one child', { exclusive: 1 }, 1.5],
        ['lone parent, one child', { exclusive: 1, livesAlone: true }, 2],
        ['lone parent, two children', { exclusive: 2, livesAlone: true }, 2.5],
        ['lone parent, three children', { exclusive: 3, livesAlone: true }, 3.5],
        ['widowed, one child', { widowedWithDependants: true, exclusive: 1 }, 2.5],
        ['lives alone after raising a child', { formerSingleParent: true }, 1.5],
        ['disabled, alone', { disabled: true }, 1.5],
        ['disabled and raised a child alone: one half only', { disabled: true, formerSingleParent: true }, 1.5],
        ['couple, both disabled', { couple: true, disabled: true, partnerDisabled: true }, 3],
        ['couple, one disabled child', { couple: true, exclusive: 1, disabledExclusive: 1 }, 3],
        ['couple, a disabled relative at home', { couple: true, disabledOthers: 1 }, 3],
    ])('%s', (_name, facts, expected) => {
        expect(parts(facts)).toBe(expected);
    });

    // Extra shares given by the official table for children in shared custody (rows: exclusive, columns: shared 1 to 4)
    it.each([
        [0, true, [0.5, 1, 1.5, 2]],
        [1, true, [1.25, 1.75, 2.25, 2.75]],
        [2, true, [2, 2.5, 3, 3.5]],
        [3, true, [3, 3.5, 4, 4.5]],
        [4, true, [4, 4.5, 5, 5.5]],
        [1, false, [0.75, 1.25, 1.75, 2.25]],
        [2, false, [1.5, 2, 2.5, 3]],
        [3, false, [2.5, 3, 3.5, 4]],
        [4, false, [3.5, 4, 4.5, 5]],
    ])('shared custody with %i exclusive children, living alone: %s', (exclusive, livesAlone, extra) => {
        extra.forEach((expected, index) => expect(parts({ exclusive, livesAlone, shared: index + 1 })).toBe(1 + expected));
    });

    it('says which cap applies to each extra half share', () => {
        expect(frShares({ ...none, couple: true, exclusive: 2 })).toMatchObject({ base: 2, ordinaryHalves: 2, loneParentHalves: 0, disabilityHalves: 0, formerLoneParent: false });
        expect(frShares({ ...none, exclusive: 2, livesAlone: true })).toMatchObject({ base: 1, ordinaryHalves: 1, loneParentHalves: 2 });
        // Only shared custody: half of the lone parent cap for each of the first two children
        expect(frShares({ ...none, shared: 1, livesAlone: true })).toMatchObject({ ordinaryHalves: 0, loneParentHalves: 1 });
        expect(frShares({ ...none, formerSingleParent: true })).toMatchObject({ ordinaryHalves: 0, formerLoneParent: true });
        expect(frShares({ ...none, disabled: true, formerSingleParent: true })).toMatchObject({ ordinaryHalves: 1, disabilityHalves: 1, formerLoneParent: false });
        // The couple's share kept by a widowed parent is itself capped, from a single share
        expect(frShares({ ...none, widowedWithDependants: true, exclusive: 1 })).toMatchObject({ base: 1, ordinaryHalves: 3, widowed: true });
    });
});

const child = (id: string, birthDate: string): HouseholdMember => ({ id, relation: 'child', name: id, birthDate });
const year = (patch: Partial<HouseholdYear>): HouseholdYear => ({ ...emptyHouseholdYear(), ...patch });

describe('French household of a year', () => {
    it('counts the couple only when it files together', () => {
        expect(frSharesOf([], year({ status: 'married' }), '2025')!.shares).toBe(2);
        expect(frSharesOf([], year({ status: 'civil_partnership', unionDate: '2025-06-01', separateReturns: true }), '2025')!.shares).toBe(1);
        // The choice of separate returns exists only for the year of the union
        expect(frSharesOf([], year({ status: 'married', separateReturns: true }), '2025')!.shares).toBe(2);
    });

    it('counts attached students like children, never those who only receive support', () => {
        const members = [child('a', '2010-05-01'), child('b', '2004-05-01'), child('c', '2003-05-01')];
        const dependants = [{ memberId: 'a', care: 'full' as const }, { memberId: 'b', care: 'attached' as const, studying: true }, { memberId: 'c', care: 'supported' as const, supportPaid: 3000 }];
        expect(frSharesOf(members, year({ status: 'married', dependants }), '2025')!.shares).toBe(3);
    });

    it('gives no share for an attached child with a family of their own', () => {
        expect(frSharesOf([child('a', '2004-05-01')], year({ status: 'married', dependants: [{ memberId: 'a', care: 'attached_family', studying: true }] }), '2025')!.shares).toBe(2);
    });

    it('has no shares of its own for a student attached to their parents', () => {
        expect(frSharesOf([], year({ status: 'single', filing: 'attached' }), '2025')).toBeNull();
    });

    it('offers what the age allows on 1 January of the income year', () => {
        expect(frDependantCares(child('a', '2010-05-01'), { studying: false, disabled: false }, '2025', youth)).toEqual(['full', 'shared', 'other_parent']);
        // 18 during the year: still a minor on 1 January, or a return of their own
        expect(frDependantCares(child('a', '2007-05-01'), { studying: true, disabled: false }, '2025', youth)).toEqual(['full', 'shared', 'other_parent', 'supported']);
        expect(frDependantCares(child('a', '2004-05-01'), { studying: false, disabled: false }, '2025', youth)).toEqual(['attached', 'attached_family', 'supported']);
        expect(frDependantCares(child('a', '2001-05-01'), { studying: true, disabled: false }, '2025', youth)).toEqual(['attached', 'attached_family', 'supported']);
        expect(frDependantCares(child('a', '2001-05-01'), { studying: false, disabled: false }, '2025', youth)).toEqual(['supported']);
        expect(frDependantCares(child('a', '1980-05-01'), { studying: false, disabled: true }, '2025', youth)).toEqual(['full', 'attached', 'attached_family', 'supported']);
        expect(frDependantCares({ id: 'x', relation: 'other', name: 'x', birthDate: '1940-01-01' }, { studying: false, disabled: false }, '2025', youth)).toEqual(['supported']);
    });

    it('flags a child kept from last year who is too old now, and a couple without a partner', () => {
        const members = [child('a', '1999-05-01')];
        const issues = frHouseholdIssues(members, year({ status: 'married', dependants: [{ memberId: 'a', care: 'attached', studying: true }] }), '2025', youth);
        expect(issues).toEqual([{ key: 'partnerMissing' }, { key: 'careNotAllowed', memberId: 'a' }]);
    });

    it('covers the partner and the attached children of a joint return', () => {
        const dependants = [{ memberId: 'a', care: 'attached' as const }, { memberId: 'b', care: 'supported' as const }];
        expect(frReturnMembers(year({ status: 'married', dependants }))).toEqual(['self', 'partner', 'a']);
        expect(frReturnMembers(year({ status: 'single' }))).toEqual(['self']);
        expect(frReturnMembers(year({ status: 'married', unionDate: '2025-03-01', separateReturns: true }))).toEqual(['self']);
    });
});

describe('how many French returns a year takes (TGLA-388)', () => {
    const partner: HouseholdMember = { id: 'partner', relation: 'partner', name: 'Alix', birthDate: '1990-02-03' };
    const kid = child('kid', '2015-05-01');
    const grown = child('grown', '2004-05-01');
    const members = [partner, kid, grown];
    const plansOf = (patch: Partial<HouseholdYear>) => frReturns(members, year(patch), '2025');

    it('is one, for someone alone or a couple who files together', () => {
        expect(plansOf({ status: 'single' })).toMatchObject([{ id: 'own', main: 'self', members: ['self'] }]);
        expect(plansOf({ status: 'married', dependants: [{ memberId: 'kid', care: 'full' }] })).toMatchObject([{ id: 'own', main: 'self', members: ['self', 'partner', 'kid'] }]);
        // Everyone files for the whole year of a separation, on their own
        expect(plansOf({ status: 'divorced', separationDate: '2025-04-01' })).toMatchObject([{ id: 'own', main: 'self', members: ['self'] }]);
        // The partner has no return to prepare until they are named
        expect(frReturns([], year({ status: 'single', cohabiting: true }), '2025')).toHaveLength(1);
    });

    it('is two for a couple without a union, never as lone parents', () => {
        const [own, theirs] = plansOf({ status: 'single', cohabiting: true, livesAlone: true, partnerStatus: 'divorced', partnerDisabled: true, birthDate: '1988-01-01', dependants: [{ memberId: 'kid', care: 'full', childOf: 'both' }] });
        expect(own).toMatchObject({ id: 'own', main: 'self', members: ['self', 'kid'] });
        expect(theirs).toMatchObject({ id: 'partner', main: 'partner', members: ['partner'], household: { status: 'divorced', disabled: true, birthDate: '1990-02-03', dependants: [] } });
        expect(theirs.household.partnerDisabled).toBeUndefined();
        expect(frSharesOf(members, own.household, '2025')!.shares).toBe(1.5);
        expect(frSharesOf(members, theirs.household, '2025')!.shares).toBe(1.5);
    });

    it('puts each child on the return of the parent who counts them', () => {
        const split = plansOf({ status: 'single', cohabiting: true, dependants: [{ memberId: 'kid', care: 'full', childOf: 'both', claimedBy: 'partner' }, { memberId: 'grown', care: 'attached', childOf: 'self' }] });
        expect(split.map(plan => plan.members)).toEqual([['self', 'grown'], ['partner', 'kid']]);
        // A child of the partner alone is theirs without having to say so
        expect(plansOf({ status: 'single', cohabiting: true, dependants: [{ memberId: 'kid', care: 'full', childOf: 'partner' }] }).map(plan => plan.members)).toEqual([['self'], ['partner', 'kid']]);
        // Shared between both parents: a quarter each
        const shared = plansOf({ status: 'single', cohabiting: true, dependants: [{ memberId: 'kid', care: 'full', childOf: 'both', claimedBy: 'shared' }] });
        expect(shared.map(plan => frSharesOf(members, plan.household, '2025')!.shares)).toEqual([1.25, 1.25]);
    });

    it('is two for the year of a union when the couple asks for it', () => {
        const plans = plansOf({ status: 'married', unionDate: '2025-06-01', separateReturns: true, livesAlone: true, dependants: [{ memberId: 'kid', care: 'full', childOf: 'both' }] });
        expect(plans.map(plan => [plan.id, plan.household.status, frSharesOf(members, plan.household, '2025')!.shares])).toEqual([['own', 'married', 1.5], ['partner', 'married', 1]]);
    });

    it('is two for the year of a death: the couple until that day, then the survivor with the same shares', () => {
        const [before, after] = plansOf({
            status: 'widowed', deathDate: '2025-04-10', lastUnion: 'civil_partnership', livesAlone: true, partnerDisabled: true,
            dependants: [{ memberId: 'kid', care: 'full', schooling: 'lower_secondary' }, { memberId: 'grown', care: 'attached' }],
        });
        expect(before).toMatchObject({ id: 'before', main: 'self', members: ['self', 'partner', 'kid'], period: { start: '2025-01-01', end: '2025-04-10' }, household: { status: 'civil_partnership' } });
        // An attached adult goes on one of the two only, schooling on the one that ends the year
        expect(before.household.dependants).toEqual([{ memberId: 'kid', care: 'full' }]);
        expect(after).toMatchObject({ id: 'after', main: 'self', members: ['self', 'joint', 'kid', 'grown'], period: { start: '2025-04-11', end: '2025-12-31' }, household: { status: 'widowed' } });
        // Couple: 2, one child: 0.5, disabled partner: 0.5; then the attached adult for the survivor
        expect(frSharesOf(members, before.household, '2025')).toMatchObject({ shares: 3, base: 2, survivor: false });
        expect(frSharesOf(members, after.household, '2025')).toMatchObject({ shares: 3.5, base: 2, survivor: true, widowed: false });
        // The year after, without the date: a widowed parent
        expect(frSharesOf(members, year({ status: 'widowed', dependants: [{ memberId: 'kid', care: 'full' }] }), '2025')).toMatchObject({ shares: 2.5, base: 1, survivor: false, widowed: true });
        expect(frSharesOf(members, year({ status: 'widowed' }), '2025')!.shares).toBe(1);
        // Nothing is left to declare after a death on the last day of the year
        expect(plansOf({ status: 'widowed', deathDate: '2025-12-31' }).map(plan => plan.id)).toEqual(['before']);
    });

    it('covers in the report of the year everyone it is about', () => {
        expect(frReturnMembers(year({ status: 'widowed', deathDate: '2025-04-10', dependants: [{ memberId: 'grown', care: 'attached' }] }))).toEqual(['self', 'partner', 'grown']);
        expect(frReturnMembers(year({ status: 'married', partnerId: 'partner-2' }))).toEqual(['self', 'partner-2']);
        expect(frReturnMembers(year({ status: 'single', cohabiting: true, dependants: [{ memberId: 'kid', care: 'full', childOf: 'partner' }] }))).toEqual(['self']);
        expect(frReturnMembers(year({ status: 'divorced', dependants: [{ memberId: 'kid', care: 'other_parent' }] }))).toEqual(['self']);
    });

    it('asks for the partner of a couple without a union, and of someone who died in the year', () => {
        expect(frHouseholdIssues([], year({ status: 'single', cohabiting: true }), '2025', youth)).toEqual([{ key: 'partnerMissing' }]);
        expect(frHouseholdIssues([], year({ status: 'widowed', deathDate: '2025-04-10' }), '2025', youth)).toEqual([{ key: 'partnerMissing' }]);
        expect(frHouseholdIssues([partner], year({ status: 'married', partnerId: 'partner-2' }), '2025', youth)).toEqual([{ key: 'partnerMissing' }]);
    });
});
