/**
 * The file of a relative, typed by hand (Epic E60 — TGLA-432): it starts with the user in their place in the family. The
 * people in between are there too: a grandchild inherits only in the place of their parent.
 */
import type { JurisdictionId } from '../jurisdictions/types';
import { GIVER_TIES, type GiverTie } from '../windfall/windfall';
import type { EstateFile, EstateMember, EstatePerson, EstateRelation } from './estate';

/** What the relative is to the user. Their spouse is not one: it is in the household's own file. */
export type RelativeTie = Exclude<GiverTie, 'spouse'>;
export const RELATIVE_TIES = GIVER_TIES.filter((tie): tie is RelativeTie => tie !== 'spouse');

/** From the closest to the one who dies, down to the user */
const PLACES: Record<RelativeTie, readonly EstateRelation[]> = {
    parent: ['child'],
    grandparent: ['child', 'grandchild'],
    great_grandparent: ['child', 'grandchild', 'great_grandchild'],
    child: ['parent'],
    sibling: ['sibling'],
    uncle_aunt: ['sibling', 'niece_nephew'],
    relative: ['relative'],
    unrelated: ['friend'],
};

export interface NewRelative {
    jurisdiction: JurisdictionId;
    region?: string;
    name: string;
    birthDate?: string;
    tie: RelativeTie;
    me: Pick<EstateMember, 'birthDate'>;
}

export const newLineId = (): string => `e-${crypto.randomUUID().slice(0, 8)}`;

export const emptyEstate = (jurisdiction: JurisdictionId): EstateFile => ({ jurisdiction, main: {}, union: 'single', people: [], assets: [], debts: [], contracts: [], gifts: [], wishes: {} });

/** `self`: the user, among the people of the file. */
export function relativeFile({ jurisdiction, region, name, birthDate, tie, me }: NewRelative): { file: EstateFile; self: string } {
    const people: EstatePerson[] = [];
    for (const relation of PLACES[tie]) {
        const parentId = people.at(-1)?.id;
        people.push({ id: newLineId(), name: '', relation, ...(parentId ? { parentId } : {}) });
    }
    const user = people[people.length - 1];
    if (me.birthDate) user.birthDate = me.birthDate;
    return { file: { ...emptyEstate(jurisdiction), ...(region ? { region } : {}), main: { name, ...(birthDate ? { birthDate } : {}) }, people }, self: user.id };
}
