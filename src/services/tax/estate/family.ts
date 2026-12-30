/**
 * Who stands where in a family (Epic E60 — TGLA-430). In France as in England, the children of someone who died take
 * their place and share their part: what each place is worth is for each country's law.
 */
import type { EstateRelation, FamilyMember } from './estate';

export interface Branch {
    /** The child, the brother or the sister it comes from */
    root: FamilyMember;
    /** Themselves, or those who take their place, with their part of it */
    heirs: ReadonlyArray<{ person: FamilyMember; part: number }>;
}

const BELOW: Partial<Record<EstateRelation, EstateRelation>> = { child: 'grandchild', grandchild: 'great_grandchild', sibling: 'niece_nephew' };
/** Whose child each of them is: a niece is a sister's */
export const PARENTS: Partial<Record<EstateRelation, EstateRelation>> = Object.fromEntries(Object.entries(BELOW).map(([above, below]) => [below, above]));

export const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** Those who are alive, and are relatives of the one who dies. */
export const alive = (relation: EstateRelation, people: readonly FamilyMember[]): FamilyMember[] =>
    people.filter(person => person.relation === relation && !person.deceased && !person.step);

function heirsOf(root: FamilyMember, people: readonly FamilyMember[]): Branch['heirs'] {
    if (!root.deceased) return [{ person: root, part: 1 }];
    const below = people.filter(({ parentId, relation }) => parentId === root.id && relation === BELOW[root.relation]).map(person => heirsOf(person, people)).filter(({ length }) => length > 0);
    return below.flatMap(heirs => heirs.map(({ person, part }) => ({ person, part: part / below.length })));
}

/** Children, or brothers and sisters, who are alive or have someone to take their place. */
export const branchesOf = (relation: 'child' | 'sibling', people: readonly FamilyMember[]): Branch[] =>
    people.filter(person => person.relation === relation && !person.step).map(root => ({ root, heirs: heirsOf(root, people) })).filter(({ heirs }) => heirs.length > 0);

/** Children, or those who take their place, in equal parts */
export const childrenOf = (people: readonly FamilyMember[]): Array<{ personId: string; part: number }> => {
    const branches = branchesOf('child', people);
    return branches.flatMap(({ heirs }) => heirs.map(({ person, part }) => ({ personId: person.id, part: part / branches.length })));
};

/** Equal parts once what each had already is counted: those who had more keep it, and receive nothing else. */
export function evenOut(amount: number, had: readonly number[]): number[] {
    let sharing = had.map((_, index) => index);
    for (;;) {
        const each = (amount + sum(sharing.map(index => had[index]))) / sharing.length;
        const still = sharing.filter(index => had[index] < each);
        if (still.length === sharing.length) return had.map((value, index) => (still.includes(index) ? each - value : 0));
        sharing = still;
    }
}
