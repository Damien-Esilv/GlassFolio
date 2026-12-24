/**
 * A couple where one of the two still studies (Epic E59 — TGLA-389). Being attached works differently from a student on
 * their own: the parents take an allowance for each person, and no share (brochure pratique 2026, p. 84 and 227).
 */
import { describe, expect, it } from 'vitest';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import type { HouseholdMember, HouseholdYear } from '../../../../../src/services/tax/household/household';
import { frDeclaration } from '../../../../../src/services/tax/jurisdictions/fr/declaration';
import { frHousehold } from '../../../../../src/services/tax/jurisdictions/fr/household';
import { declarationContext, returnsOf, salary, type ContextInput } from '../../../helpers/declarationContext';

const partner: HouseholdMember = { id: 'partner', relation: 'partner', name: 'Alix', birthDate: '2002-09-10' };
const baby: HouseholdMember = { id: 'baby', relation: 'child', name: 'Noa', birthDate: '2024-02-02' };
/** The user is 27 and works; their spouse is 22 and studies */
const couple: Partial<HouseholdYear> = { status: 'married', birthDate: '1998-01-15', partnerStudying: true };
/** The tax administration's own simulator, read on 24 December 2026: 55 000 € and 30 000 € of salaries, that is 76 500 € taxable */
const parents = { taxableIncome: 76_500, shares: 2, couple: true };
const income = [salary(9_000), salary(9_000, { memberId: 'partner', nature: 'student_job' })];

const build = (household: Partial<HouseholdYear>, over: ContextInput = {}): Declaration => frDeclaration.build(declarationContext({ householdMembers: [partner], ...over, household }));
const boxes = (declaration: Declaration): Record<string, number | string> =>
    Object.fromEntries(declaration.forms.flatMap(form => form.boxes.map(box => [box.boxId, box.kind === 'text' ? box.text ?? 'X' : box.amount])));
const choice = (declaration: Declaration, id: string) => declaration.choices.find(item => item.id === id);

describe('a spouse who studies', () => {
    it('has the exemption for students on their own column', () => {
        expect(boxes(build(couple, { income }))).toMatchObject({ M: 'X', '1AJ': 9_000, '1BJ': 3_595 });
    });

    it('lets the couple be attached: one of the two is enough', () => {
        expect(build(couple, { income }).duty).toEqual({ status: 'choiceCouple', attachable: true });
        expect(build({ ...couple, partnerStudying: false }, { income }).duty).toEqual({ status: 'required', attachable: false });
        expect(build({ ...couple, birthDate: '2005-06-01', partnerStudying: false }, { income }).duty.attachable).toBe(true);
    });

    it('compares both ways with the parents, to the euro of the official simulator', () => {
        expect(choice(build(couple, { income }), 'filing')).toMatchObject({ advisory: true, chosen: 'own', saving: 0, params: { support: 13_710 } });
        const known = choice(build({ ...couple, parents }, { income }), 'filing')!;
        // Attached: two people in box N, their salaries in 1CJ and 1DJ. Support: 13 710 € off the parents' income
        expect(known.options).toEqual([{ value: 'own', total: 9_158 }, { value: 'support', total: 5_045 }, { value: 'attached', total: 8_401 }]);
        expect(known.best).toBe('support');
    });

    it('counts their child in the allowance', () => {
        const household = { ...couple, parents, dependants: [{ memberId: 'baby', care: 'full' as const }] };
        const two = choice(build({ ...couple, parents }), 'filing')!;
        const three = choice(build(household, { householdMembers: [partner, baby] }), 'filing')!;
        const attached = (item: typeof two): number => item.options.find(({ value }) => value === 'attached')!.total!;
        expect([attached(two), attached(three)]).toEqual([5_045, 3_601]);
    });

    it('gives the attached couple the boxes for the parents, and how many people they add', () => {
        const declaration = build({ ...couple, filing: 'attached' }, { income });
        expect(declaration.duty.status).toBe('attached');
        expect(boxes(declaration)).toMatchObject({ '1CJ': 9_000, '1DJ': 3_595 });
        expect(boxes(declaration)).not.toHaveProperty('1BJ');
        expect(declaration.checks).toContainEqual(expect.objectContaining({ key: 'attachedFamily', params: { count: 2, allowance: 13_710 } }));
    });

    it('cannot be attached and file two returns the year of the union', () => {
        const household: Partial<HouseholdYear> = { ...couple, unionDate: '2025-06-14', separateReturns: true, filing: 'attached' };
        const returns = returnsOf({ household, householdMembers: [partner], income });
        expect(returns.map(({ plan }) => [plan.id, plan.members])).toEqual([['own', ['self', 'partner']]]);
        const declaration = frDeclaration.build(returns[0].context);
        expect(boxes(declaration)).toMatchObject({ '1CJ': 9_000, '1DJ': 3_595 });
        expect(choice(declaration, 'union')).toBeUndefined();
    });
});

describe('a student who has a family without a union', () => {
    const student: Partial<HouseholdYear> = { status: 'single', birthDate: '2002-03-03', studying: true };

    it('is attached with their child through the allowance, never a share', () => {
        const alone = choice(build({ ...student, livesAlone: true, parents, dependants: [{ memberId: 'baby', care: 'full' }] }, { householdMembers: [baby] }), 'filing')!;
        // Two people, no income: the figures of an attached couple without any
        expect(alone.options.find(({ value }) => value === 'attached')!.total).toBe(5_045);
        expect(alone.params).toMatchObject({ support: 13_710 });
    });

    it('leaves their partner a return of their own', () => {
        const household: Partial<HouseholdYear> = { ...student, cohabiting: true, filing: 'attached' };
        const plans = frHousehold.returns([partner], { status: 'single', filing: 'own', dependants: [], ...household }, '2025');
        expect(plans.map(({ id, household: { filing } }) => [id, filing])).toEqual([['own', 'attached'], ['partner', 'own']]);
    });
});

describe('the parents who help a young couple', () => {
    const child: HouseholdMember = { id: 'kim', relation: 'child', name: 'Kim', birthDate: '2000-05-05' };
    const supported = (family: boolean) => build(
        { status: 'married', birthDate: '1970-01-01', dependants: [{ memberId: 'kim', care: 'supported', supportPaid: 20_000, ...(family ? { supportsFamily: true } : {}) }] },
        { householdMembers: [{ ...partner, birthDate: '1971-01-01' }, child], income: [salary(55_000), salary(30_000, { memberId: 'partner' })] },
    );

    it('deduct up to twice as much when they are the only ones to help', () => {
        expect(boxes(supported(false))['6EL']).toBe(6_855);
        const alone = supported(true);
        expect(boxes(alone)['6EL']).toBe(13_710);
        expect(alone.tax.total).toBe(5_045);
    });
});

describe('who can be attached, for the form and the tools', () => {
    const year = (over: Partial<HouseholdYear>): HouseholdYear => ({ status: 'single', filing: 'own', dependants: [], ...over });
    const attachable = (over: Partial<HouseholdYear>, members: HouseholdMember[] = [partner]): boolean => frHousehold.attachable!(members, year(over), '2025');

    it('follows the age on 1 January, the studies and a disability, of either spouse', () => {
        expect(attachable(couple)).toBe(true);
        expect(attachable({ ...couple, partnerStudying: false })).toBe(false);
        expect(attachable({ ...couple, partnerStudying: false, partnerDisabled: true })).toBe(true);
        expect(attachable({ birthDate: '2005-06-01' })).toBe(true);
        // A partner without a union never opens it for the other
        expect(attachable({ birthDate: '1998-01-15', cohabiting: true, partnerStudying: true })).toBe(false);
        expect(attachable({})).toBe(false);
    });

    it('is open the year they turn 18, not before', () => {
        expect(attachable({ birthDate: '2007-06-01' })).toBe(true);
        expect(attachable({ birthDate: '2009-06-01' })).toBe(false);
    });

    it('is closed to the return that follows a death', () => {
        expect(attachable({ status: 'widowed', deathDate: '2025-05-05', birthDate: '2005-06-01' })).toBe(false);
    });
});
