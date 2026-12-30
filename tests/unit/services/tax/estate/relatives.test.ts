/** The file of a relative, with the user in their family (Epic E60 — TGLA-432). */
import { describe, expect, it } from 'vitest';
import { RELATIVE_TIES, relativeFile, type RelativeTie } from '../../../../../src/services/tax/estate/relatives';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { viewOf, type EstateFile } from '../../../../../src/services/tax/estate/estate';
import { asset, DAY } from './estateFiles';

const relative = (tie: RelativeTie, over: object = {}): { file: EstateFile; self: string } => relativeFile({ jurisdiction: 'FR', name: 'Monique', tie, me: { birthDate: '1990-01-02' }, ...over });
/** From the closest to the one who dies, down to the user */
const line = ({ file }: { file: EstateFile }): unknown[] => file.people.map(({ relation, parentId }) => [relation, parentId !== undefined]);

describe('relativeFile', () => {
    it('puts the user where they stand in the family', () => {
        expect(Object.fromEntries(RELATIVE_TIES.map(tie => [tie, line(relative(tie))]))).toEqual({
            parent: [['child', false]],
            grandparent: [['child', false], ['grandchild', true]],
            great_grandparent: [['child', false], ['grandchild', true], ['great_grandchild', true]],
            child: [['parent', false]],
            sibling: [['sibling', false]],
            uncle_aunt: [['sibling', false], ['niece_nephew', true]],
            relative: [['relative', false]],
            unrelated: [['friend', false]],
        });
    });

    it('knows the user, their birth date, and nothing else', () => {
        const { file, self } = relative('parent', { birthDate: '1954-03-04', region: 'wales' });
        expect(file).toMatchObject({ main: { name: 'Monique', birthDate: '1954-03-04' }, region: 'wales', union: 'single', assets: [], debts: [], contracts: [], gifts: [], wishes: {} });
        expect(file.people).toEqual([{ id: self, name: '', relation: 'child', birthDate: '1990-01-02' }]);
        expect(relative('parent', { me: {} }).file.people[0]).not.toHaveProperty('birthDate');
    });

    it('has the parent in between inherit first, and the user only in their place', () => {
        const { file, self } = relative('grandparent');
        const heirs = (people: EstateFile['people']): string[] => getJurisdiction('FR').estate.estimate(viewOf({ ...file, assets: [asset('cash', 100_000)], people }, 'main', DAY)).heirs.map(({ personId }) => personId);
        expect(heirs(file.people)).toEqual([file.people[0].id]);
        expect(heirs(file.people.map((person, index) => (index === 0 ? { ...person, deceased: true } : person)))).toEqual([self]);
    });
});
