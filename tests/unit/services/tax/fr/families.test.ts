/** The French return of every kind of family, the year it changes included (Epic E59 — TGLA-388). */
import { describe, expect, it } from 'vitest';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import type { HouseholdMember, HouseholdYear } from '../../../../../src/services/tax/household/household';
import { frDeclaration } from '../../../../../src/services/tax/jurisdictions/fr/declaration';
import { declarationContext, document, rental, returnsOf, salary, type ContextInput } from '../../../helpers/declarationContext';

const partner: HouseholdMember = { id: 'partner', relation: 'partner', name: 'Alix', birthDate: '1990-02-03' };
const lou: HouseholdMember = { id: 'lou', relation: 'child', name: 'Lou', birthDate: '2015-05-01' };
const sam: HouseholdMember = { id: 'sam', relation: 'child', name: 'Sam', birthDate: '2017-05-01' };
const members = [partner, lou, sam];
type Family = Partial<HouseholdYear> & Pick<HouseholdYear, 'dependants'>;

const build = (household: Partial<HouseholdYear>, over: ContextInput = {}): Declaration[] =>
    returnsOf({ householdMembers: members, ...over, household }).map(({ context }) => frDeclaration.build(context));
const boxes = (declaration: Declaration): Record<string, number | string> =>
    Object.fromEntries(declaration.forms.flatMap(form => form.boxes.map(box => [box.boxId, box.kind === 'text' ? box.text ?? 'X' : box.amount])));
const choice = (declaration: Declaration, id: string) => declaration.choices.find(item => item.id === id);
const checks = (declaration: Declaration): string[] => declaration.checks.map(({ key }) => key);

describe('a couple without a union', () => {
    const both: Family = { status: 'single', cohabiting: true, dependants: [{ memberId: 'lou', care: 'full', childOf: 'both' }, { memberId: 'sam', care: 'full', childOf: 'both' }] };

    it('files two returns, each with its own income in the first column', () => {
        const [mine, theirs] = build(both, { income: [salary(30_000), salary(45_000, { memberId: 'partner' })] });
        expect(boxes(mine)).toMatchObject({ C: 'X', F: 2, '1AJ': 30_000 });
        expect(boxes(theirs)).toMatchObject({ C: 'X', '1AJ': 45_000 });
        expect(boxes(mine)).not.toHaveProperty('T');
        expect(boxes(theirs)).not.toHaveProperty('1BJ');
        expect([mine.shares, theirs.shares]).toEqual([2, 1]);
        expect(checks(mine)).toContain('cohabitingTwoReturns');
    });

    it('finds who should count the children, between the two taxes added up', () => {
        const income = [salary(20_000), salary(60_000, { memberId: 'partner' })];
        const [mine, theirs] = build(both, { income });
        const children = choice(mine, 'children')!;
        expect(children).toMatchObject({ advisory: true, settledIn: 'household', chosen: 'self', best: 'partner' });
        expect(children.options.map(({ value }) => value)).toEqual(['self', 'partner', 'split', 'shared']);
        const total = Object.fromEntries(children.options.map(option => [option.value, option.total!]));
        expect(total.self).toBe(mine.tax.total + theirs.tax.total);
        const moved = build({ ...both, dependants: both.dependants.map(dependant => ({ ...dependant, claimedBy: 'partner' as const })) }, { income });
        expect(total.partner).toBe(moved[0].tax.total + moved[1].tax.total);
        expect(choice(moved[0], 'children')).toMatchObject({ chosen: 'partner', best: 'partner' });
        expect(children.saving).toBe(Math.max(...Object.values(total)) - Math.min(...Object.values(total)));
        // The partner's page shows the same choice
        expect(choice(theirs, 'children')).toEqual(children);
    });

    it('says who takes whom when splitting them is worth it', () => {
        // Same income on both sides: a half share each beats two on one side, once capped
        const [mine] = build(both, { income: [salary(60_000), salary(60_000, { memberId: 'partner' })] });
        const split = choice(mine, 'children')!.options.find(({ value }) => value === 'split')!;
        expect(split.claims).toHaveLength(2);
        expect(new Set(split.claims!.map(({ claim }) => claim))).toEqual(new Set(['self', 'partner']));
    });

    it('never moves the child of one parent only', () => {
        const [mine] = build({ status: 'single', cohabiting: true, dependants: [{ memberId: 'lou', care: 'full', childOf: 'partner' }] }, { income: [salary(30_000)] });
        expect(choice(mine, 'children')).toBeUndefined();
        expect(boxes(mine)).not.toHaveProperty('F');
    });

    it('moves the income of a child with them', () => {
        const grown: HouseholdMember = { id: 'grown', relation: 'child', name: 'Max', birthDate: '2005-01-01' };
        const household: Family = { status: 'single', cohabiting: true, dependants: [{ memberId: 'grown', care: 'attached', childOf: 'both' }] };
        const income = [salary(30_000), salary(30_000, { memberId: 'partner' }), salary(20_000, { memberId: 'grown' })];
        const [mine] = build(household, { income, householdMembers: [partner, grown] });
        const moved = build({ ...household, dependants: [{ ...household.dependants[0], claimedBy: 'partner' }] }, { income, householdMembers: [partner, grown] });
        expect(boxes(moved[1])).toMatchObject({ '1AJ': 30_000, '1CJ': 20_000, J: 1 });
        const total = Object.fromEntries(choice(mine, 'children')!.options.map(option => [option.value, option.total]));
        expect(total).toEqual({ self: expect.any(Number), partner: moved[0].tax.total + moved[1].tax.total });
        expect(total.self).toBe(total.partner);
    });
});

describe('the year of a union', () => {
    const wedding: Family = { status: 'married', unionDate: '2025-06-14', dependants: [{ memberId: 'lou', care: 'full', childOf: 'both' }] };
    const income = [salary(60_000), salary(5_000, { memberId: 'partner' })];

    it('writes its date in line X, on one return or on both', () => {
        expect(boxes(build(wedding, { income })[0])).toMatchObject({ M: 'X', X: '14/06/2025' });
        const apart = build({ ...wedding, separateReturns: true }, { income });
        expect(apart.map(boxes)).toEqual([expect.objectContaining({ M: 'X', B: 'X', X: '14/06/2025', '1AJ': 60_000 }), expect.objectContaining({ M: 'X', B: 'X', X: '14/06/2025', '1AJ': 5_000 })]);
    });

    it('compares one return with two at their best, children included', () => {
        const [joint] = build(wedding, { income });
        const union = choice(joint, 'union')!;
        const apart = build({ ...wedding, separateReturns: true }, { income });
        const cheapestApart = Math.min(...choice(apart[0], 'children')!.options.map(({ total }) => total!));
        expect(union.options).toEqual([{ value: 'joint', total: joint.tax.total }, { value: 'separate', total: cheapestApart }]);
        expect(choice(apart[0], 'union')).toMatchObject({ chosen: 'separate', options: union.options });
        // Who counts the children is only asked when there are two returns
        expect(choice(joint, 'children')).toBeUndefined();
    });
});

describe('the year of a separation', () => {
    it('ticks the situation of 31 December, with its date', () => {
        const [mine, ...others] = build({ status: 'divorced', separationDate: '2025-09-02', livesAlone: true, dependants: [{ memberId: 'lou', care: 'shared' }] }, { income: [salary(30_000)] });
        expect(others).toEqual([]);
        expect(boxes(mine)).toMatchObject({ D: 'X', Y: '02/09/2025', T: 'X', H: 1, '1AJ': 30_000 });
        expect(checks(mine)).toContain('separationYear');
    });

    it('deducts the support paid for a child who lives with the other parent, without a cap', () => {
        const [mine] = build({ status: 'divorced', dependants: [{ memberId: 'lou', care: 'other_parent', supportPaid: 8_000 }] }, { income: [salary(30_000)] });
        expect(boxes(mine)).toMatchObject({ D: 'X', '6GU': 8_000 });
        expect(boxes(mine)).not.toHaveProperty('F');
        expect(mine.shares).toBe(1);
    });
});

describe('the year of a death', () => {
    const death: Family = { status: 'widowed', deathDate: '2025-04-10', lastUnion: 'civil_partnership', dependants: [{ memberId: 'lou', care: 'full', schooling: 'lower_secondary' }] };

    it('prepares the couple until that day, then the survivor', () => {
        const [before, after] = build(death, { income: [salary(20_000), salary(9_000, { memberId: 'partner' })] });
        expect(boxes(before)).toMatchObject({ O: 'X', Z: '10/04/2025', F: 1, '1AJ': 20_000, '1BJ': 9_000 });
        expect(boxes(before)).not.toHaveProperty('7EA');
        expect(boxes(after)).toMatchObject({ V: 'X', F: 1, '1AJ': 20_000, '7EA': 1 });
        expect(boxes(after)).not.toHaveProperty('Z');
        expect(boxes(after)).not.toHaveProperty('1BJ');
        expect([before.shares, after.shares]).toEqual([2.5, 2.5]);
        expect(checks(before)).toContain('deathTwoReturns');
        expect(checks(after)).toEqual(expect.arrayContaining(['deathTwoReturns', 'deathHeirs']));
    });

    it('says which figures were split by days, and shares the support paid the same way', () => {
        const household = { ...death, dependants: [{ memberId: 'lou', care: 'other_parent' as const, supportPaid: 3_650 }] };
        const contexts = returnsOf({ household, householdMembers: members, income: [salary(20_000)] }).map(({ context }) => ({ ...context, earnedIncome: { ...context.earnedIncome, prorated: true } }));
        const [before, after] = contexts.map(context => frDeclaration.build(context));
        // 100 days, then 265
        expect([boxes(before)['6GU'], boxes(after)['6GU']]).toEqual([1_000, 2_650]);
        expect(checks(before)).toContain('splitByDays');
        expect(before.amounts.find(({ concept }) => concept === 'salaries')).toMatchObject({ source: 'estimate' });
    });
});

describe('what each return leaves to the other', () => {
    it("gives the partner's return their own rent, in the first column", () => {
        const context = declarationContext({ main: 'partner', householdMembers: members, household: { status: 'single' }, members: ['partner'], rentals: [rental({ kind: 'longTerm', holderId: 'partner', amounts: { rents: 6_000 } })] });
        expect(boxes(frDeclaration.build(context))).toMatchObject({ '5NI': 6_000 });
    });

    it('marks a statement as received even when its yearly figures cannot be used as they are', () => {
        const [{ context }] = returnsOf({ household: { status: 'widowed', deathDate: '2025-04-10' }, householdMembers: members, documents: [document({ kind: 'fr_prefilled', amounts: { salaries: 40_000 } })], income: [salary(12_000)] });
        const before = frDeclaration.build(context);
        expect(before.documents).toContainEqual({ kind: 'fr_prefilled', received: true });
        expect(before.amounts.find(({ concept }) => concept === 'salaries')).toMatchObject({ amount: 12_000 });
        expect(before.amounts.find(({ concept }) => concept === 'salaries')!.prefilled).toBeUndefined();
        expect(checks(before)).toContain('documentsWholeYear');
    });
});
