/**
 * An estate in France (Epic E60 — TGLA-430). Who inherits, and the duties, are the worked examples of
 * service-public.gouv.fr (F2529, F14198, F35794) and of the BOFiP (ENR-DMTG-10-50-50, 10-50-80, 10-10-20-20).
 */
import { describe, expect, it } from 'vitest';
import { estimateEstate, viewOf, type DeathEstimate, type EstateFile, type EstateSide } from '../../../../../src/services/tax/estate/estate';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile, figure, heir, notes, person, received, step, taxes, totals, worth } from './estateFiles';

const spec = getJurisdiction('FR').estate;
const both = (over: Partial<EstateFile>, side: EstateSide = 'main', day = DAY): { first: DeathEstimate; second?: DeathEstimate } => estimateEstate(spec, estateFile(over), side, day);
const first = (over: Partial<EstateFile>, side: EstateSide = 'main', day = DAY): DeathEstimate => both(over, side, day).first;
/** 62 on the day: the use of something is worth 40 % of it, the bare ownership 60 % */
const partner = { name: 'Camille', birthDate: '1964-02-01' };

describe('who inherits without a will', () => {
    it('gives the spouse the use of everything when every child is of both, and the rest to the children', () => {
        const estimate = first({ union: 'married', partner, people: [child('jules'), child('ines')], assets: worth(400_000) });
        expect(totals(estimate)).toEqual({ partner: 160_000, jules: 120_000, ines: 120_000 });
        expect(received(estimate, 'partner', 'usufruct')).toBe(160_000);
        expect(received(estimate, 'jules', 'bare')).toBe(120_000);
    });

    it('lets the spouse take a quarter outright instead', () => {
        const estimate = first({ union: 'married', partner, people: [child('jules'), child('ines')], assets: worth(400_000), wishes: { main: { partner: 'quarter' } } });
        expect(totals(estimate)).toEqual({ partner: 100_000, jules: 150_000, ines: 150_000 });
        expect(received(estimate, 'partner', 'full')).toBe(100_000);
    });

    it('leaves only that quarter to the spouse when a child is not of both', () => {
        const estimate = first({ union: 'married', partner, people: [child('jules'), child('leo', { of: 'main' })], assets: worth(400_000) });
        expect(totals(estimate)).toEqual({ partner: 100_000, jules: 150_000, leo: 150_000 });
    });

    it('has nothing for the children of the spouse', () => {
        const estimate = first({ union: 'married', partner, people: [child('jules'), child('zoe', { of: 'partner' })], assets: worth(400_000) });
        expect(heir(estimate, 'zoe')).toBeUndefined();
        expect(notes(estimate)).toContain('stepChildren');
    });

    it.each(['civil_partnership', 'cohabiting'] as const)('has nothing for a partner in a %s: the children share it all', union => {
        const estimate = first({ union, partner, people: [child('jules'), child('ines')], assets: worth(400_000) });
        expect(totals(estimate)).toEqual({ jules: 200_000, ines: 200_000 });
        expect(notes(estimate)).toContain('partnerNothing');
    });

    it('shares between the spouse and the parents when there is no child', () => {
        const couple = (...people: ReturnType<typeof person>[]): Record<string, number> => totals(first({ union: 'married', partner, people, assets: worth(400_000) }));
        expect(couple(person('mum', 'parent'), person('dad', 'parent'))).toEqual({ partner: 200_000, mum: 100_000, dad: 100_000 });
        expect(couple(person('mum', 'parent'), person('dad', 'parent', { deceased: true }))).toEqual({ partner: 300_000, mum: 100_000 });
        expect(couple(person('sam', 'sibling'))).toEqual({ partner: 400_000 });
    });

    it('goes to the parents, brothers and sisters of someone alone', () => {
        const alone = (...people: ReturnType<typeof person>[]): Record<string, number> => totals(first({ people, assets: worth(400_000) }));
        const [mum, dad, sam, eve] = [person('mum', 'parent'), person('dad', 'parent'), person('sam', 'sibling'), person('eve', 'sibling')];
        expect(alone(mum, dad, sam, eve)).toEqual({ mum: 100_000, dad: 100_000, sam: 100_000, eve: 100_000 });
        expect(alone(mum, sam)).toEqual({ mum: 100_000, sam: 300_000 });
        expect(alone(sam, eve)).toEqual({ sam: 200_000, eve: 200_000 });
        expect(alone(mum, dad)).toEqual({ mum: 200_000, dad: 200_000 });
        expect(alone(mum)).toEqual({ mum: 400_000 });
        expect(alone(person('cousin', 'relative'))).toEqual({ cousin: 400_000 });
        expect(alone(person('friend', 'friend'))).toEqual({});
    });

    it('says so when nobody inherits', () => {
        expect(notes(first({ people: [person('friend', 'friend')], assets: worth(10_000) }))).toContain('noHeir');
    });

    it('puts the children of a child who died in their place, and leaves out those whose parent is alive', () => {
        const estimate = first({
            people: [child('anne'), child('marc', { deceased: true }), person('tom', 'grandchild', { of: 'both', parentId: 'marc' }), person('lea', 'grandchild', { of: 'both', parentId: 'marc' }), person('max', 'grandchild', { of: 'both', parentId: 'anne' })],
            assets: worth(400_000),
        });
        expect(totals(estimate)).toEqual({ anne: 200_000, tom: 100_000, lea: 100_000 });
        // The allowance of their parent is shared between them: 50 000 € each
        expect(step(estimate, 'tom', 'allowance')).toBe(-50_000);
        expect(taxes(estimate)).toEqual({ anne: 18_194, tom: 8_194, lea: 8_194 });
    });
});

describe('what a will can change', () => {
    it('can leave a quarter to anyone with three children: 50 000 € out of 200 000 €', () => {
        const people = [child('a'), child('b'), child('c'), person('friend', 'friend')];
        const estimate = first({ people, assets: worth(200_000), wishes: { main: { legacies: [{ id: 'l', personId: 'friend', amount: 80_000 }] } } });
        expect(totals(estimate)).toEqual({ friend: 50_000, a: 50_000, b: 50_000, c: 50_000 });
        expect(notes(estimate)).toContain('legaciesReduced');
    });

    it.each([[1, 100_000], [2, 66_666.67]] as const)('with %d child, %d € out of 200 000 €', (count, free) => {
        const people = [...Array.from({ length: count }, (_, index) => child(`c${index}`)), person('friend', 'friend')];
        expect(totals(first({ people, assets: worth(200_000), wishes: { main: { legacies: [{ id: 'l', personId: 'friend', share: 1 }] } } })).friend).toBe(free);
    });

    it('keeps a quarter for a spouse without children', () => {
        const estimate = first({ union: 'married', partner, people: [person('friend', 'friend')], assets: worth(200_000), wishes: { main: { legacies: [{ id: 'l', personId: 'friend', share: 1 }] } } });
        expect(totals(estimate)).toEqual({ friend: 150_000, partner: 50_000 });
    });

    it('can leave one thing to someone, and the rest follows the law', () => {
        const estimate = first({
            people: [child('a'), child('b')], assets: [...worth(200_000), asset('watch', 40_000, { kind: 'other' })],
            wishes: { main: { legacies: [{ id: 'l', personId: 'a', assetId: 'watch' }] } },
        });
        expect(totals(estimate)).toEqual({ a: 140_000, b: 100_000 });
        expect(received(estimate, 'a', 'legacy')).toBe(40_000);
    });

    it('can leave everything the law allows to a partner without a union, at the highest rate', () => {
        const alone = first({ union: 'cohabiting', partner, assets: worth(101_594), wishes: { main: { partner: 'everything' } } });
        expect(alone.heirs).toHaveLength(1);
        expect(taxes(alone)).toEqual({ partner: 60_000 });
        const united = first({ union: 'civil_partnership', partner, people: [child('a')], assets: worth(200_000), wishes: { main: { partner: 'everything' } } });
        expect(totals(united)).toEqual({ partner: 100_000, a: 100_000 });
        expect(taxes(united)).toEqual({ partner: 0, a: 0 });
    });

    it('lets spouses give each other more, with a deed', () => {
        const people = [child('a'), child('b'), child('c')];
        const share = (choice: 'quarter_and_usufruct' | 'everything'): Record<string, number> =>
            totals(first({ union: 'married', partner, people, assets: worth(400_000), wishes: { main: { partner: choice } } }));
        // A quarter, and the use of the other three: 100 000 € + 40 % of 300 000 €
        expect(share('quarter_and_usufruct')).toEqual({ partner: 220_000, a: 60_000, b: 60_000, c: 60_000 });
        expect(share('everything')).toEqual({ partner: 100_000, a: 100_000, b: 100_000, c: 100_000 });
    });

    it('offers each couple the choices the law gives them', () => {
        const choices = (over: Partial<EstateFile>): string[] => spec.partnerChoices(viewOf(estateFile(over), 'main', DAY)).map(({ id, needsDeed }) => (needsDeed ? `${id}*` : id));
        expect(choices({ union: 'married', partner, people: [child('a')] })).toEqual(['usufruct', 'quarter', 'quarter_and_usufruct*', 'everything*']);
        expect(choices({ union: 'married', partner, people: [child('a', { of: 'main' })] })).toEqual(['quarter', 'usufruct*', 'quarter_and_usufruct*', 'everything*']);
        expect(choices({ union: 'married', partner, people: [person('mum', 'parent')] })).toEqual(['law', 'everything*']);
        expect(choices({ union: 'married', partner })).toEqual(['law']);
        expect(choices({ union: 'cohabiting', partner, people: [child('a')] })).toEqual(['nothing', 'everything*']);
        expect(choices({})).toEqual([]);
        // The use of things is worth nothing definite without an age
        expect(choices({ union: 'married', partner: { name: 'Camille' }, people: [child('a')] })).toEqual(['quarter', 'everything*']);
        expect(notes(first({ union: 'married', partner: { name: 'Camille' }, people: [child('a')], assets: worth(10_000) }))).toContain('partnerBirthDateMissing');
    });
});

describe('gifts already made', () => {
    const gift = (personId: string, amount: number, over: object = {}) => ({ id: `${personId}-${amount}`, personId, amount, date: '2003-06-14', ...over });

    it('count as an advance on the share of a child', () => {
        // BOFiP, example 1: 430 000 € left, 130 000 € given to one of two sons
        const estimate = first({ people: [child('a'), child('b')], assets: worth(430_000), gifts: [gift('a', 130_000)] });
        expect(totals(estimate)).toEqual({ a: 150_000, b: 280_000 });
        expect(taxes(estimate)).toEqual({ a: 8_194, b: 34_194 });
    });

    it('leave nothing more to a child who had more than their share', () => {
        // BOFiP, example 2: 260 000 € left, 300 000 € given
        const estimate = first({ people: [child('a'), child('b')], assets: worth(260_000), gifts: [gift('a', 300_000)] });
        expect(totals(estimate)).toEqual({ b: 260_000 });
        expect(taxes(estimate)).toEqual({ b: 30_194 });
    });

    it('do not, when they were given on top of it', () => {
        const estimate = first({ people: [child('a'), child('b')], assets: worth(400_000), gifts: [gift('a', 60_000, { extra: true })] });
        expect(totals(estimate)).toEqual({ a: 200_000, b: 200_000 });
    });

    it('use the allowance and the low brackets for fifteen years', () => {
        const estate = (date: string): DeathEstimate => first({ people: [child('a')], assets: worth(150_000), gifts: [gift('a', 130_000, { date })] });
        expect(taxes(estate('2011-06-15'))).toEqual({ a: 8_194 });
        const recent = estate('2011-06-16');
        expect(step(recent, 'a', 'allowance')).toBeUndefined();
        // 150 000 € taxed at 20 %, above the 30 000 € of the gift
        expect(taxes(recent)).toEqual({ a: 30_000 });
    });

    it('of the one whose place is taken use the allowance, and one\'s own the low brackets (BOFiP, ENR-DMTG-10-50-50, § 70 and 110)', () => {
        const people = [child('anne'), child('marc', { deceased: true }), person('tom', 'grandchild', { of: 'both', parentId: 'marc' })];
        const tom = (...gifts: ReturnType<typeof gift>[]): Array<number | undefined> => {
            const estimate = first({ people, assets: worth(300_000), gifts });
            return [step(estimate, 'tom', 'allowance'), heir(estimate, 'tom')?.tax];
        };
        expect(tom()).toEqual([-100_000, 8_194]);
        // 60 000 € of the allowance went to their father: 110 000 € are taxed, from the lowest bracket
        expect(tom(gift('marc', 60_000, { date: '2020-06-15', extra: true }))).toEqual([-40_000, 20_194]);
        // 100 000 € were given to them, 68 135 € of it taxed: what they inherit comes on top, at 20 %
        expect(tom(gift('tom', 100_000, { date: '2020-06-15' }))).toEqual([-100_000, 10_000]);
    });

    it('leave the allowance alone when they were exempt family gifts of money', () => {
        const estimate = first({ people: [child('a')], assets: worth(150_000), gifts: [gift('a', 31_865, { date: '2020-01-10', familyCash: true })] });
        expect(taxes(estimate)).toEqual({ a: 8_194 });
    });

    it('made to a stranger reduce what is left to give freely', () => {
        const people = [child('a'), person('friend', 'friend')];
        const estimate = first({ people, assets: worth(200_000), gifts: [gift('friend', 100_000)], wishes: { main: { legacies: [{ id: 'l', personId: 'friend', share: 1 }] } } });
        // Half of 300 000 € is free, 100 000 € is gone already
        expect(totals(estimate)).toEqual({ friend: 50_000, a: 150_000 });
    });
});

describe('the duties', () => {
    const alone = (heirPerson: ReturnType<typeof person>, amount: number): number => first({ people: [heirPerson], assets: worth(amount) }).tax;

    it.each([
        ['child', 150_000, {}, 8_194], ['child', 300_000, { disabled: true }, 6_329], ['sibling', 50_000, {}, 12_888], ['sibling', 200_000, { disabled: true }, 8_691],
        ['parent', 150_000, {}, 8_194], ['relative', 21_594, {}, 11_000], ['sibling', 500_000, { spared: true }, 0],
    ] as const)('for a %s with %d € %o are %d €', (relation, amount, over, duty) => {
        expect(alone(person('heir', relation, over), amount)).toBe(duty);
    });

    it('are those of a nephew when nobody else is there, and of a brother when several branches share', () => {
        const dead = (id: string) => person(id, 'sibling', { deceased: true });
        const nephew = (id: string, parentId: string) => person(id, 'niece_nephew', { parentId });
        // One branch only: they inherit on their own, 7 967 € each then 55 %
        const one = first({ people: [dead('sam'), nephew('n1', 'sam'), nephew('n2', 'sam')], assets: worth(35_934) });
        expect(taxes(one)).toEqual({ n1: 5_500, n2: 5_500 });
        // Two branches: the brother's 15 932 € are shared, then 35 %
        const two = first({ people: [person('eve', 'sibling'), dead('sam'), nephew('n1', 'sam'), nephew('n2', 'sam')], assets: worth(71_864) });
        expect(totals(two)).toEqual({ eve: 35_932, n1: 17_966, n2: 17_966 });
        expect(taxes(two)).toEqual({ eve: 7_000, n1: 3_500, n2: 3_500 });
    });

    it('are nothing for a charity, and the highest for someone without a family tie', () => {
        const wishes = (personId: string) => ({ main: { legacies: [{ id: 'l', personId, amount: 11_594 }] } });
        const people = [person('msf', 'charity'), person('friend', 'friend'), child('zoe', { of: 'partner' })];
        expect(heir(first({ people, assets: worth(50_000), wishes: wishes('msf') }), 'msf')).toMatchObject({ tax: 0, exempt: 'charity' });
        expect(heir(first({ people, assets: worth(50_000), wishes: wishes('friend') }), 'friend')?.tax).toBe(6_000);
        expect(heir(first({ people, union: 'married', partner, assets: worth(50_000), wishes: wishes('zoe') }), 'zoe')?.tax).toBe(6_000);
    });

    it('take off the allowance of a disability for a partner without a union too', () => {
        const left = (disabled: boolean): number | undefined => first({ union: 'cohabiting', partner: { ...partner, disabled }, assets: worth(170_919), wishes: { main: { partner: 'everything' } } }).tax;
        // 60 % of what is above 1 594 €, then above 1 594 € and 159 325 €
        expect(left(false)).toBe(101_595);
        expect(left(true)).toBe(6_000);
    });

    it('are worked out on the bare ownership only, from the age of the one who has the use', () => {
        const estate = (birthDate: string): DeathEstimate => first({ union: 'married', partner: { ...partner, birthDate }, people: [child('a')], assets: worth(400_000) });
        expect(received(estate('1955-06-15'), 'a', 'bare')).toBe(280_000); // 71 that day: 70 %
        expect(received(estate('1955-06-16'), 'a', 'bare')).toBe(240_000); // still 70: 60 %
        expect(heir(estate('1955-06-15'), 'partner')).toMatchObject({ tax: 0, exempt: 'partner' });
    });

    it('need no declaration for a small estate', () => {
        expect(notes(first({ people: [child('a')], assets: [asset('cash', 40_000)] }))).toContain('noDeclaration');
        expect(notes(first({ people: [child('a')], assets: [asset('cash', 60_000)] }))).not.toContain('noDeclaration');
        expect(notes(first({ people: [person('sam', 'sibling')], assets: [asset('cash', 40_000)] }))).not.toContain('noDeclaration');
    });
});

describe('what the estate is worth', () => {
    it('counts half of what the couple owns together, and all of what is theirs alone', () => {
        const couple = (over: Partial<EstateFile>): number | undefined => figure(first({
            union: 'married', partner, people: [child('a')],
            assets: [asset('ours', 200_000, { holder: 'both' }), asset('mine', 100_000, { holder: 'main' }), asset('yours', 50_000, { holder: 'partner' }), asset('inherited', 30_000, { holder: 'main', owner: 'main' })],
            ...over,
        }), 'owned');
        // Married without a contract: whoever's name it is in, unless it is a property of their own
        expect(couple({ regime: 'community' })).toBe(205_000);
        expect(couple({ regime: 'separation' })).toBe(230_000);
        expect(couple({ regime: 'universal' })).toBe(0);
        expect(couple({ union: 'civil_partnership', regime: undefined })).toBe(230_000);
    });

    it('adds furniture at 5 %, takes off debts and the funeral, but not a loan an insurance repays', () => {
        const estimate = first({
            people: [child('a')], assets: [asset('flat', 200_000, { kind: 'property' })],
            debts: [{ id: 'loan', label: '', amount: 40_000 }, { id: 'insured', label: '', amount: 25_000, insured: true }],
        });
        expect([figure(estimate, 'owned'), figure(estimate, 'movables'), figure(estimate, 'debts'), figure(estimate, 'funeral'), figure(estimate, 'taxed')]).toEqual([200_000, 10_000, -40_000, -1_500, 168_500]);
        // What the heir really receives has no invented furniture
        expect(totals(estimate)).toEqual({ a: 158_500 });
        expect(step(estimate, 'a', 'base')).toBe(168_500);
    });

    it('takes 20 % off the main home while the spouse or a young child lives in it', () => {
        const home = (over: Partial<EstateFile>): number | undefined => figure(first({ assets: [asset('home', 300_000, { kind: 'home' }), asset('furniture', 0, { kind: 'movables' })], ...over }), 'homeReduction');
        expect(home({ people: [child('a', { birthDate: '2000-01-01' })] })).toBeUndefined();
        expect(home({ people: [child('a', { birthDate: '2010-01-01' })] })).toBe(-60_000);
        expect(home({ people: [child('a', { birthDate: '2010-01-01', livesElsewhere: true })] })).toBeUndefined();
        expect(home({ people: [child('a', { birthDate: '1990-01-01', disabled: true })] })).toBe(-60_000);
        expect(home({ union: 'civil_partnership', partner, assets: [asset('home', 300_000, { kind: 'home', holder: 'both' })] })).toBe(-30_000);
        expect(home({ union: 'cohabiting', partner, people: [child('zoe', { of: 'partner', birthDate: '2015-01-01' })] })).toBeUndefined();
    });

    it('says when there is more to repay than to receive', () => {
        const estimate = first({ people: [child('a')], assets: [asset('cash', 10_000)], debts: [{ id: 'loan', label: '', amount: 40_000 }] });
        expect(estimate).toMatchObject({ tax: 0, total: 0 });
        expect(notes(estimate)).toContain('debtsExceed');
    });
});

describe('a business, leased land and woods, once their conditions are signed', () => {
    const firm = asset('firm', 1_000_000, { kind: 'business', committed: true });
    const alone = (assets: EstateFile['assets'], over: Partial<EstateFile> = {}): Partial<EstateFile> => ({ people: [child('a')], assets: [...worth(0), ...assets], ...over });

    it('count for a quarter of a family business, which passes on whole', () => {
        const signed = first(alone([firm]));
        expect([figure(signed, 'owned'), figure(signed, 'relief'), figure(signed, 'taxed')]).toEqual([1_001_500, -750_000, 250_000]);
        expect([totals(signed), taxes(signed)]).toEqual([{ a: 1_000_000 }, { a: 28_194 }]);
        const unsigned = first(alone([{ ...firm, committed: undefined }]));
        expect([figure(unsigned, 'relief'), taxes(unsigned)]).toEqual([undefined, { a: 212_962 }]);
    });

    it('leave the exempt part out of the flat rate for furniture', () => {
        expect(figure(first({ people: [child('a')], assets: [firm, asset('cash', 1_500)] }), 'movables')).toBe(12_575);
    });

    it('take off a loan on it for the part that is taxed only, though the heirs owe all of it', () => {
        const estimate = first(alone([firm], { debts: [{ id: 'l', label: '', amount: 200_000, assetId: 'firm' }, { id: 'm', label: '', amount: 10_000 }] }));
        expect([figure(estimate, 'debts'), figure(estimate, 'taxed'), totals(estimate)]).toEqual([-60_000, 190_000, { a: 790_000 }]);
        expect(notes(estimate)).toContain('reliefDebts');
        expect(notes(first(alone([firm])))).not.toContain('reliefDebts');
    });

    it('take half off, not three quarters, above a limit for each one who receives land: the last lines of the BOFiP', () => {
        // 600 000 € at 75 % and 20 000 € at 50 %: 160 000 € left to tax
        const land = asset('land', 620_000, { kind: 'farmland', committed: true });
        const estimate = first(alone([land]));
        expect([step(estimate, 'a', 'base'), step(estimate, 'a', 'farmlandAbove'), step(estimate, 'a', 'taxable')]).toEqual([155_000, 5_000, 60_000]);
        const shared = first(alone([land], { people: [child('a'), child('b')] }));
        expect([step(shared, 'a', 'base'), step(shared, 'a', 'farmlandAbove')]).toEqual([77_500, undefined]);
    });

    it('take three quarters off woods managed for long', () => {
        expect(figure(first(alone([asset('wood', 200_000, { kind: 'woodland', committed: true })])), 'relief')).toBe(-150_000);
    });

    it('go with the thing a will leaves to someone', () => {
        const estimate = first(alone([asset('cash2', 600_000), { ...firm, value: 400_000 }], { people: [child('a'), person('tom', 'friend')], wishes: { main: { legacies: [{ id: 'l', personId: 'tom', assetId: 'firm' }] } } }));
        expect([totals(estimate), step(estimate, 'tom', 'base'), taxes(estimate).tom]).toEqual([{ a: 600_000, tom: 400_000 }, 100_000, 59_044]);
    });

    it('still count at the second death, for the part the survivor received', () => {
        const { second } = both({ union: 'married', regime: 'separation', partner, people: [child('a'), child('b')], assets: [...worth(0), firm], wishes: { main: { partner: 'quarter' } } });
        expect(second && [figure(second, 'owned'), figure(second, 'relief')]).toEqual([250_000, -187_500]);
    });

    it('are not worked out for a year whose rules are not known here: it says so', () => {
        const before = first(alone([firm]), 'main', '2025-06-15');
        expect([figure(before, 'relief'), notes(before).includes('reliefUnknown')]).toEqual([undefined, true]);
        expect(notes(first(alone([firm])))).not.toContain('reliefUnknown');
    });
});

describe('a plan free of income tax', () => {
    it('closes at the death: the social contributions on its gain are due', () => {
        const plan = (gain?: number): DeathEstimate => first({ people: [child('a')], assets: [asset('pea', 100_000, { kind: 'tax_free', ...(gain ? { gain } : {}) })] });
        expect(plan(40_000).notes).toContainEqual({ key: 'planCloses', params: { amount: 7_440 } });
        expect(notes(plan())).not.toContain('planCloses');
    });
});

describe('life insurance and pension plans', () => {
    const contract = (value: number, over: object = {}) => ({ id: 'av', kind: 'life_insurance' as const, label: '', value, ...over });

    it('go to the spouse first, free of tax, then to the children, outside the estate', () => {
        const married = first({ union: 'married', partner, people: [child('a')], contracts: [contract(300_000)] });
        expect(received(married, 'partner', 'lifeInsurance')).toBe(300_000);
        expect(married.tax).toBe(0);
        const alone = first({ people: [child('a'), child('b')], assets: worth(0), contracts: [contract(505_000)] });
        expect(totals(alone)).toEqual({ a: 252_500, b: 252_500 });
        // 100 000 € each above 152 500 €, at 20 %
        expect(taxes(alone)).toEqual({ a: 20_000, b: 20_000 });
        expect(figure(alone, 'owned')).toBe(1_500);
    });

    it('join the estate when nobody is named and there is no family for it', () => {
        const estimate = first({ people: [person('sam', 'sibling')], assets: worth(0), contracts: [contract(50_000)] });
        expect(figure(estimate, 'owned')).toBe(51_500);
        expect(estimate.tax).toBe(12_888);
    });

    it('have one allowance for each beneficiary, whatever the number of contracts', () => {
        const beneficiaries = [{ personId: 'friend', share: 1 }];
        const estimate = first({ people: [person('friend', 'friend')], contracts: [contract(152_500, { beneficiaries }), contract(800_000, { id: 'av2', beneficiaries })] });
        expect(estimate.tax).toBe(171_250);
    });

    it('share one allowance for what was paid in after 70: the example of the BOFiP', () => {
        const people = [person('x', 'friend'), person('y', 'friend'), person('z', 'friend')];
        const estimate = first({
            people,
            contracts: ([['x', 143_000], ['y', 83_000], ['z', 30_000]] as const).map(([personId, paid]) => contract(paid * 1.2, { id: personId, contributions: paid, lateContributions: paid, beneficiaries: [{ personId, share: 1 }] })),
        });
        expect(people.map(({ id }) => Math.round(step(estimate, id, 'lateAllowance') ?? 0))).toEqual([-17_037, -9_889, -3_574]);
        // Then the 1 594 € of someone without a tie, at 60 %: gains are never taxed
        expect(taxes(estimate)).toEqual({ x: 74_621, y: 42_910, z: 14_899 });
    });

    it('keep that allowance for those who are taxed, and add the rest to the share of an heir', () => {
        const estimate = first({
            union: 'married', partner, people: [child('a')], assets: worth(90_000),
            contracts: [contract(120_000, { contributions: 100_000, lateContributions: 100_000, beneficiaries: [{ personId: 'partner', share: 0.5 }, { personId: 'a', share: 0.5 }] })],
        });
        // 50 000 € paid in for the child, less 30 500 €, on top of what the estate leaves them
        expect(step(estimate, 'a', 'lateAllowance')).toBe(-30_500);
        expect(heir(estimate, 'partner')?.tax).toBe(0);
    });

    it('split a contract paid into before and after 70, and never tax more than what is paid out', () => {
        const friend = [person('friend', 'friend')];
        const beneficiaries = [{ personId: 'friend', share: 1 }];
        const mixed = first({ people: friend, contracts: [contract(400_000, { contributions: 320_000, lateContributions: 80_000, beneficiaries })] });
        // Three quarters under the first rule: 300 000 € − 152 500 €; the 80 000 € paid late under the second
        expect(step(mixed, 'friend', 'insuranceTaxable')).toBe(147_500);
        expect(step(mixed, 'friend', 'lateContributions')).toBe(80_000);
        const lost = first({ people: friend, contracts: [contract(60_000, { contributions: 90_000, lateContributions: 90_000, beneficiaries })] });
        expect(step(lost, 'friend', 'lateContributions')).toBe(60_000);
    });

    it('tax a pension plan like life insurance before 70, and in full after', () => {
        const plan = (birthDate: string): DeathEstimate => first({ main: { birthDate }, people: [child('a')], assets: worth(0), contracts: [{ id: 'per', kind: 'pension', label: '', value: 200_000 }] });
        expect(plan('1956-06-16').tax).toBe(9_500);
        // 70 that day: 200 000 € − 30 500 € − 100 000 €, on the scale
        expect(step(plan('1956-06-15'), 'a', 'lateContributions')).toBe(200_000);
        expect(plan('1956-06-15').tax).toBe(12_094);
    });

    it('leave the spouse the use of the money and the children the rest, when their clause says so', () => {
        const over = { main: { birthDate: '1966-05-12' }, union: 'married' as const, regime: 'separation' as const, partner, people: [child('a'), child('b')] };
        // 62 years old: 40 % for the use. Each child has 120,000 €, less 60 % of 152,500 €, at 20 %
        const { first: death, second } = both({ ...over, contracts: [contract(400_000, { split: true })] });
        expect([received(death, 'partner', 'insuranceUse'), received(death, 'a', 'insuranceBare'), step(death, 'a', 'insuranceAllowance')]).toEqual([160_000, 120_000, -91_500]);
        expect(taxes(death)).toEqual({ partner: 0, a: 5_700, b: 5_700 });
        // Nothing of it is taxed again: the children have all of it when the use ends
        expect([second && figure(second, 'owned'), second?.tax, second && notes(second).includes('usufructEnds')]).toEqual([0, 0, true]);
        // Named outright too: never more than one allowance in all
        const named = [{ personId: 'partner', share: 0.5 }, { personId: 'a', share: 0.5 }];
        expect(step(first({ ...over, contracts: [contract(400_000, { split: true, beneficiaries: named })] }), 'a', 'insuranceAllowance')).toBe(-152_500);
        // Without the age of the spouse nobody can say what the use is worth
        expect(received(first({ ...over, partner: { name: 'Camille' }, contracts: [contract(400_000, { split: true })] }), 'partner', 'lifeInsurance')).toBe(400_000);
    });

    it('share the allowance on what was paid in after 70 in the same way, the part of the spouse being lost', () => {
        const estimate = first({ union: 'married', regime: 'separation', partner, people: [child('a'), child('b')], contracts: [contract(100_000, { contributions: 100_000, lateContributions: 100_000, split: true })] });
        expect([step(estimate, 'a', 'lateContributions'), step(estimate, 'a', 'lateAllowance')]).toEqual([30_000, -9_150]);
    });

    it('count apart for a grandchild who stands for their parent', () => {
        const estimate = first({
            people: [child('anne'), child('marc', { deceased: true }), person('tom', 'grandchild', { of: 'both', parentId: 'marc' })], assets: worth(160_000),
            contracts: [contract(60_500, { contributions: 60_500, lateContributions: 60_500, beneficiaries: [{ personId: 'tom', share: 1 }] })],
        });
        // 80 000 € in place of their parent: under the 100 000 €; 30 000 € of insurance with 1 594 € only
        expect(taxes(estimate)).toEqual({ anne: 0, tom: 3_876 });
    });
});

describe('the second death of a couple', () => {
    const couple: Partial<EstateFile> = { union: 'married', regime: 'community', partner, people: [child('a'), child('b')], assets: [asset('all', 800_000), asset('furniture', 0, { kind: 'movables' })] };

    it('leaves the use of things without any tax', () => {
        const { first: one, second } = both(couple);
        expect(totals(one)).toEqual({ partner: 159_400, a: 119_550, b: 119_550 });
        // The other half of the 800 000 €, and nothing of what the children own already
        expect(second && figure(second, 'owned')).toBe(400_000);
        expect(second && totals(second)).toEqual({ a: 199_250, b: 199_250 });
        // Said there, since nothing in the figures shows it
        expect(second && notes(second)).toContain('usufructEnds');
        expect(notes(one)).not.toContain('usufructEnds');
    });

    it('taxes again what the survivor received outright', () => {
        const { second } = both({ ...couple, wishes: { main: { partner: 'quarter' } } });
        expect(second && figure(second, 'owned')).toBe(499_625);
        expect(second && notes(second)).not.toContain('usufructEnds');
    });

    it('still counts the home for less when a young child lives there with the survivor', () => {
        const { second } = both({ union: 'married', regime: 'separation', partner, people: [child('a', { birthDate: '2015-01-01' })], assets: [...worth(0), asset('home', 400_000, { kind: 'home' })], wishes: { main: { partner: 'quarter' } } });
        expect(second && [figure(second, 'owned'), figure(second, 'homeReduction')]).toEqual([100_000, -20_000]);
    });

    it('counts the life insurance the survivor received', () => {
        const { second } = both({ ...couple, contracts: [{ id: 'av', kind: 'life_insurance', label: '', value: 100_000, holder: 'main' }] });
        expect(second && figure(second, 'owned')).toBe(500_000);
    });

    it('is everything at once when they own everything together', () => {
        const { first: one, second } = both({ ...couple, regime: 'universal' });
        expect(one).toMatchObject({ tax: 0, total: 0 });
        expect(second && figure(second, 'owned')).toBe(800_000);
    });

    it('leaves out the children who are not theirs', () => {
        const { second } = both({ ...couple, people: [child('a'), child('leo', { of: 'main' })] });
        expect(second && Object.keys(totals(second))).toEqual(['a']);
    });

    it('can be seen from the other side, and never exists for someone alone', () => {
        const mine: Partial<EstateFile> = { ...couple, regime: 'separation', assets: [asset('mine', 100_000, { holder: 'main' }), asset('yours', 300_000, { holder: 'partner' })] };
        expect(figure(both(mine, 'main').first, 'owned')).toBe(100_000);
        expect(figure(both(mine, 'partner').first, 'owned')).toBe(300_000);
        expect(both({ people: [child('a')] }).second).toBeUndefined();
    });
});
