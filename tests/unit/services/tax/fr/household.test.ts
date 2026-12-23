import { describe, expect, it } from 'vitest';
import { frDependantCares, frHouseholdIssues, frReturnMembers, frShares, frSharesOf } from '../../../../../src/services/tax/jurisdictions/fr/household';
import { emptyHouseholdYear, type HouseholdMember, type HouseholdYear } from '../../../../../src/services/tax/household/household';
import { getRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';

const youth = getRegistryEntry('FR', '2025')!.params.youth;
const none = { couple: false, widowedWithDependants: false, exclusive: 0, shared: 0, disabledExclusive: 0, disabledShared: 0, disabledOthers: 0, livesAlone: false, formerSingleParent: false, disabled: false, partnerDisabled: false };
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
        expect(frSharesOf([], year({ status: 'married' }))!.shares).toBe(2);
        expect(frSharesOf([], year({ status: 'civil_partnership', unionDate: '2025-06-01', separateReturns: true }))!.shares).toBe(1);
        // The choice of separate returns exists only for the year of the union
        expect(frSharesOf([], year({ status: 'married', separateReturns: true }))!.shares).toBe(2);
    });

    it('counts attached students like children, never those who only receive support', () => {
        const members = [child('a', '2010-05-01'), child('b', '2004-05-01'), child('c', '2003-05-01')];
        const dependants = [{ memberId: 'a', care: 'full' as const }, { memberId: 'b', care: 'attached' as const, studying: true }, { memberId: 'c', care: 'supported' as const, supportPaid: 3000 }];
        expect(frSharesOf(members, year({ status: 'married', dependants }))!.shares).toBe(3);
    });

    it('gives no share for an attached child with a family of their own', () => {
        expect(frSharesOf([child('a', '2004-05-01')], year({ status: 'married', dependants: [{ memberId: 'a', care: 'attached_family', studying: true }] }))!.shares).toBe(2);
    });

    it('has no shares of its own for a student attached to their parents', () => {
        expect(frSharesOf([], year({ status: 'single', filing: 'attached' }))).toBeNull();
    });

    it('offers what the age allows on 1 January of the income year', () => {
        expect(frDependantCares(child('a', '2010-05-01'), { studying: false, disabled: false }, '2025', youth)).toEqual(['full', 'shared']);
        // 18 during the year: still a minor on 1 January, or a return of their own
        expect(frDependantCares(child('a', '2007-05-01'), { studying: true, disabled: false }, '2025', youth)).toEqual(['full', 'shared', 'supported']);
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
