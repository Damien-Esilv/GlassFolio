/**
 * An estate in the United Kingdom (Epic E60 — TGLA-431): the worked examples of GOV.UK (Inheritance Tax, residence
 * nil-rate band, unused threshold) and of the Inheritance Tax Manual (IHTM12124, 14143, 14611, 45010, 45011).
 */
import { describe, expect, it } from 'vitest';
import { estimateEstate, viewOf, type DeathEstimate, type EstateFile, type EstateGift, type EstateSide } from '../../../../../src/services/tax/estate/estate';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile, figure, heir, notes, person, received, step, taxes, totals } from './estateFiles';

const spec = getJurisdiction('UK').estate;
const file = (over: Partial<EstateFile>): EstateFile => estateFile({ jurisdiction: 'UK', region: 'england', ...over });
const both = (over: Partial<EstateFile>, day = DAY, side: EstateSide = 'main'): { first: DeathEstimate; second?: DeathEstimate } => estimateEstate(spec, file(over), side, day);
const first = (over: Partial<EstateFile>, day = DAY): DeathEstimate => both(over, day).first;
const partner = { name: 'Simon' };
const gift = (personId: string, date: string, amount: number): EstateGift => ({ id: `${personId}-${date}`, personId, date, amount });
/** What is given before the yearly exemption, of this year and of the one before, is taken off */
const withExemption = (amount: number, years = 2): number => amount + years * 3_000;

describe('debts that only joint things can pay', () => {
    it('are still owed by the survivor, once', () => {
        const { first, second } = both({ union: 'married', partner, people: [child('a')], assets: [asset('home', 300_000, { kind: 'home', owner: 'both' })], debts: [{ id: 'd', label: '', amount: 40_000 }] });
        expect(received(first, 'partner', 'joint')).toBe(110_000);
        expect(second?.total).toBe(260_000);
    });
});

describe('the tax on an estate', () => {
    it('is 40 % above the threshold: £70,000 on £500,000', () => {
        const estimate = first({ people: [child('a')], assets: [asset('all', 500_000)] });
        expect(estimate.tax).toBe(70_000);
        expect([figure(estimate, 'owned'), figure(estimate, 'threshold'), figure(estimate, 'taxedAt')]).toEqual([500_000, -325_000, 175_000]);
    });

    it('is nothing for a spouse or a charity', () => {
        const wishes = { main: { partner: 'everything' as const, legacies: [{ id: 'l', personId: 'oxfam', amount: 100_000 }] } };
        const estimate = first({ union: 'married', partner, people: [person('oxfam', 'charity')], assets: [asset('all', 2_000_000)], wishes });
        expect(estimate.tax).toBe(0);
        expect(heir(estimate, 'partner')).toMatchObject({ exempt: 'partner', total: 1_900_000 });
        expect(heir(estimate, 'oxfam')).toMatchObject({ exempt: 'charity', total: 100_000 });
    });

    it('is shared by those who are taxed, in proportion to what they receive', () => {
        const people = [child('a'), person('friend', 'friend'), person('oxfam', 'charity')];
        const legacies = [{ id: 'l', personId: 'friend', amount: 125_000 }, { id: 'm', personId: 'oxfam', amount: 1_000 }];
        expect(taxes(first({ people, assets: [asset('all', 501_000)], wishes: { main: { legacies } } }))).toEqual({ a: 52_500, friend: 17_500, oxfam: 0 });
    });

    it('is 36 % when a tenth goes to charity', () => {
        const estate = (amount: number, gifts: EstateGift[] = []): DeathEstimate => first({
            people: [child('a'), person('trust', 'charity')], assets: [asset('all', 750_000)], gifts, wishes: { main: { legacies: [{ id: 'l', personId: 'trust', amount }] } },
        }, '2026-07-17');
        expect(estate(50_000).tax).toBe(135_000);
        expect(notes(estate(50_000))).toContain('charityRate');
        // £150,000 given four years before leaves less of the threshold: £7,500 are missing
        const given = [gift('a', '2022-07-17', withExemption(150_000))];
        expect(estate(50_000, given).tax).toBe(210_000);
        expect(estate(57_500, given).tax).toBe(186_300);
    });
});

describe('gifts of the last seven years', () => {
    it('use the threshold first, the oldest before the others', () => {
        // Sally: a gift of nine years before does not count, one of £325,000 uses the threshold, the next is taxed at 32 %
        const estimate = first({
            people: [person('brother', 'sibling'), person('sister', 'sibling'), person('friend', 'friend'), child('a')], assets: [asset('all', 400_000)],
            gifts: [gift('friend', '2019-07-01', withExemption(100_000, 1)), gift('brother', '2013-07-01', 50_000), gift('sister', '2018-05-01', withExemption(325_000))],
        }, '2022-07-01');
        expect(taxes(estimate)).toEqual({ friend: 32_000, a: 160_000 });
        expect(step(estimate, 'friend', 'giftTaxed')).toBe(100_000);
        expect(heir(estimate, 'friend')).toMatchObject({ total: 0, received: [] });
    });

    it('pay less with time, on what is above the threshold only', () => {
        const albert = (over: Partial<EstateFile> = {}): DeathEstimate => first({
            people: [person('x', 'friend'), person('y', 'friend')], gifts: [gift('x', '2009-01-01', withExemption(100_000)), gift('y', '2009-02-01', 300_000)], ...over,
        }, '2012-06-20');
        expect(step(albert(), 'y', 'giftTaxed')).toBe(75_000);
        expect(taxes(albert())).toEqual({ y: 24_000 });
        expect(albert({ union: 'widowed', unusedBands: { threshold: 1, home: 1 } }).tax).toBe(0);
    });

    it('stop counting after seven years, day for day', () => {
        const estate = (date: string): number => first({ people: [child('a')], assets: [asset('all', 325_000)], gifts: [gift('a', date, withExemption(10_000))] }).tax;
        expect(estate('2019-06-15')).toBe(0);
        expect(estate('2019-06-16')).toBe(4_000);
    });

    it('never count up to £3,000 a year, with what is left of the year before', () => {
        const counted = (...gifts: EstateGift[]): number | undefined => figure(first({ people: [child('a'), child('b')], assets: [asset('all', 1)], gifts }), 'gifts');
        // Mark: £2,000, then £4,000 the next year
        expect(counted(gift('a', '2024-01-10', 2_000), gift('b', '2025-01-10', 4_000))).toBeUndefined();
        expect(counted(gift('a', '2024-01-10', 2_000), gift('b', '2025-01-10', 5_000))).toBe(1_000);
        // What was left two years before is lost
        expect(counted(gift('a', '2022-05-01', 3_000), gift('b', '2025-01-10', 9_000))).toBe(3_000);
        // Small gifts, to anyone, on top of it
        expect(counted(gift('a', '2025-01-10', 6_000), gift('b', '2025-01-11', 250))).toBeUndefined();
        expect(counted(gift('a', '2025-01-10', 6_000), gift('b', '2025-01-11', 251))).toBe(251);
    });

    it('take the yearly exemption in order, and share it on a same day', () => {
        const left = (one: EstateGift, other: EstateGift): Array<number | undefined> => {
            const estimate = first({ people: [person('ahmad', 'friend'), person('ajay', 'friend')], gifts: [gift('ajay', '2020-06-20', 325_000 + 6_000), one, other] });
            return ['ahmad', 'ajay'].map(id => heir(estimate, id)?.steps.filter(({ key }) => key === 'giftTaxed').at(-1)?.amount);
        };
        // The year before used all of its exemption: only £3,000 are there
        expect(left(gift('ahmad', '2021-07-01', 4_000), gift('ajay', '2021-07-02', 8_000))).toEqual([1_000, 8_000]);
        expect(left(gift('ahmad', '2021-08-03', 4_000), gift('ajay', '2021-08-03', 8_000))).toEqual([3_000, 6_000]);
    });
});

describe('a home left to children or grandchildren', () => {
    const home = (value: number, over = {}) => asset('home', value, { kind: 'home', ...over });
    const leave = (...legacies: Array<{ personId: string; assetId?: string; amount?: number; share?: number }>): EstateFile['wishes'] => ({ main: { legacies: legacies.map((legacy, index) => ({ id: `l${index}`, ...legacy })) } });

    it('adds up to £175,000 to the threshold', () => {
        const estimate = first({ union: 'married', partner, people: [child('a')], assets: [home(300_000), asset('rest', 190_000)], wishes: { main: { partner: 'nothing' } } });
        expect([figure(estimate, 'homeBand'), figure(estimate, 'threshold'), estimate.tax]).toEqual([-175_000, -315_000, 0]);
        // £10,000 of the threshold are left for the survivor, and nothing of the band of the home
        expect(estimate.unusedBands?.threshold).toBeCloseTo(10_000 / 325_000, 10);
        expect(estimate.unusedBands?.home).toBe(0);
    });

    it('counts for what it is worth at most', () => {
        const estimate = first({ union: 'married', partner, people: [child('son')], assets: [home(100_000), asset('rest', 900_000)], wishes: { main: { partner: 'everything', ...leave({ personId: 'son', assetId: 'home' }, { personId: 'son', amount: 400_000 }).main } } });
        expect(figure(estimate, 'taxedAt')).toBe(75_000);
        expect(estimate.unusedBands?.home).toBeCloseTo(75_000 / 175_000, 10);
    });

    it('does not cover gifts', () => {
        const estate = (given: number, over: Partial<EstateFile>): DeathEstimate => first({ people: [child('a'), person('nephew', 'friend')], gifts: [gift('nephew', '2023-06-15', withExemption(given))], ...over });
        expect(figure(estate(100_000, { assets: [home(200_000), asset('rest', 250_000)] }), 'taxedAt')).toBe(50_000);
        const large = estate(700_000, { people: [person('grand', 'grandchild'), person('nephew', 'friend')], assets: [home(500_000), asset('rest', 250_000)], wishes: leave({ personId: 'grand', share: 1 }) });
        expect(step(large, 'nephew', 'giftTaxed')).toBe(375_000);
        expect(figure(large, 'taxedAt')).toBe(575_000);
    });

    it('counts for step-children, not for nephews', () => {
        const people = [child('step', { of: 'partner' }), person('nephew', 'niece_nephew')];
        const estate = (over: Partial<EstateFile>): number | undefined => figure(first({ people, partner, assets: [home(500_000)], wishes: { main: { partner: 'nothing', legacies: [{ id: 'l', personId: 'step', share: 0.5 }, { id: 'm', personId: 'nephew', share: 0.5 }] } }, ...over }), 'homeBand');
        expect(estate({ union: 'married' })).toBe(-175_000);
        expect(estate({ union: 'cohabiting' })).toBeUndefined();
    });

    it('adds less above two million, for the survivor too', () => {
        const estate = (wishes: EstateFile['wishes']): DeathEstimate => first({ union: 'married', partner, people: [child('a')], assets: [home(450_000), asset('rest', 1_650_000)], wishes });
        // £100,000 above: £50,000 less
        expect(figure(estate({ main: { partner: 'nothing' } }), 'homeBand')).toBe(-125_000);
        expect(notes(estate({ main: { partner: 'nothing' } }))).toContain('homeBandTapered');
        expect(estate({ main: { partner: 'nothing', ...leave({ personId: 'partner', assetId: 'home' }).main } }).unusedBands?.home).toBeCloseTo(125_000 / 175_000, 10);
    });

    it('takes off the loan on it', () => {
        expect(figure(first({ people: [child('a')], assets: [home(400_000), asset('rest', 600_000)], debts: [{ id: 'mortgage', label: '', amount: 300_000, assetId: 'home' }] }), 'homeBand')).toBe(-100_000);
    });
});

describe('who inherits without a will in England and Wales', () => {
    const couple: Partial<EstateFile> = { union: 'married', partner, people: [child('a'), child('b')], assets: [asset('all', 1_000_000), asset('things', 20_000, { kind: 'movables' })] };

    it('gives the spouse belongings, £322,000 and half of the rest; the children have the other half', () => {
        expect(totals(first(couple))).toEqual({ partner: 681_000, a: 169_500, b: 169_500 });
        expect(totals(first({ ...couple, assets: [asset('all', 300_000)] }))).toEqual({ partner: 300_000 });
        expect(totals(first({ ...couple, people: [person('mum', 'parent')] }))).toEqual({ partner: 1_020_000 });
    });

    it('has nothing for a partner without a union, nor for step-children', () => {
        const estimate = first({ ...couple, union: 'cohabiting', people: [child('a'), child('zoe', { of: 'partner' })] });
        expect(totals(estimate)).toEqual({ a: 1_020_000 });
        expect(notes(estimate)).toEqual(expect.arrayContaining(['partnerNothing', 'stepChildren']));
    });

    it('follows the family in its order', () => {
        const alone = (...people: ReturnType<typeof person>[]): Record<string, number> => totals(first({ people, assets: [asset('all', 300_000)] }));
        // Mary: a third each, and the third of a son who died shared between his two children
        expect(alone(child('jack', { deceased: true }), child('joseph'), child('jessica'), person('robert', 'grandchild', { parentId: 'jack' }), person('rosie', 'grandchild', { parentId: 'jack' })))
            .toEqual({ joseph: 100_000, jessica: 100_000, robert: 50_000, rosie: 50_000 });
        expect(alone(person('mum', 'parent'), person('sam', 'sibling'))).toEqual({ mum: 300_000 });
        expect(alone(person('sam', 'sibling'), person('eve', 'sibling', { deceased: true }), person('kim', 'niece_nephew', { parentId: 'eve' }), person('gran', 'grandparent'))).toEqual({ sam: 150_000, kim: 150_000 });
        expect(alone(person('gran', 'grandparent'), person('aunt', 'relative'))).toEqual({ gran: 300_000 });
        expect(notes(first({ people: [person('friend', 'friend')], assets: [asset('all', 300_000)] }))).toContain('noHeir');
    });

    it('is another law in Scotland and Northern Ireland: a will says who has what', () => {
        const choices = (region: string, over: Partial<EstateFile> = {}): string[] =>
            spec.partnerChoices(viewOf(file({ union: 'married', partner, people: [child('a')], region, ...over }), 'main', DAY)).map(({ id, needsDeed }) => (needsDeed ? `${id}*` : id));
        expect(choices('wales')).toEqual(['law', 'everything*', 'nothing*']);
        expect(choices('scotland')).toEqual(['everything*', 'nothing*']);
        expect(choices('england', { union: 'cohabiting' })).toEqual(['nothing', 'everything*']);
        expect(choices('england', { people: [] })).toEqual(['law']);
        expect(notes(first({ ...couple, region: 'northern_ireland' }))).toContain('regionLaw');
    });
});

describe('what a couple owns together', () => {
    const couple: Partial<EstateFile> = { union: 'married', partner, people: [child('a')], assets: [asset('home', 600_000, { kind: 'home', holder: 'both' }), asset('mine', 100_000)], wishes: { main: { partner: 'nothing' } } };

    it('goes to the survivor, whatever the will says', () => {
        const estimate = first(couple);
        expect(received(estimate, 'partner', 'joint')).toBe(300_000);
        expect(totals(estimate)).toEqual({ partner: 300_000, a: 100_000 });
        expect(notes(estimate)).toContain('jointPasses');
    });

    it('is taxed when they are not united', () => {
        const estimate = first({ ...couple, union: 'cohabiting', assets: [asset('home', 1_000_000, { kind: 'home', holder: 'both' })] });
        expect(taxes(estimate)).toEqual({ partner: 70_000 });
    });

    it('pays the debts that nothing else can pay', () => {
        const estimate = first({ union: 'cohabiting', partner, assets: [asset('home', 1_000_000, { kind: 'home', holder: 'both' })], debts: [{ id: 'd', label: '', amount: 100_000, holder: 'both' }] });
        expect(totals(estimate)).toEqual({ partner: 450_000 });
        expect(estimate.tax).toBe(50_000);
    });

    it('can be left by a will once it is owned in shares', () => {
        const estimate = first({ ...couple, wishes: { main: { partner: 'nothing', legacies: [{ id: 'l', personId: 'a', assetId: 'home' }] } } });
        expect(totals(estimate)).toEqual({ a: 400_000 });
        expect(notes(estimate)).toContain('ownedInShares');
    });
});

describe('the second death of a couple', () => {
    const couple: Partial<EstateFile> = { union: 'married', partner, people: [child('a')], assets: [asset('home', 600_000, { kind: 'home', holder: 'both' }), asset('mine', 400_000)] };

    it('has both thresholds when the first one left everything to the other: a million free of tax', () => {
        const { first: one, second } = both({ ...couple, wishes: { main: { partner: 'everything' } } });
        expect(one.tax).toBe(0);
        expect(one.unusedBands).toEqual({ threshold: 1, home: 1 });
        expect(second && [figure(second, 'owned'), figure(second, 'homeBand'), figure(second, 'threshold'), second.tax]).toEqual([1_000_000, -350_000, -650_000, 0]);
    });

    it('has what the first one did not use of theirs', () => {
        // Carole: £130,000 to the children, the rest to her husband: 60 % of the threshold is left
        const { first: one } = both({ ...couple, assets: [asset('all', 600_000)], wishes: { main: { partner: 'everything', legacies: [{ id: 'l', personId: 'a', amount: 130_000 }] } } });
        expect(one.unusedBands?.threshold).toBeCloseTo(0.6, 10);
    });

    it('has only one when they were not united', () => {
        const { first: one, second } = both({ ...couple, union: 'cohabiting', wishes: { main: { partner: 'everything' } } });
        expect(one.unusedBands).toBeUndefined();
        // £700,000 left to a partner: £375,000 taxed, and that tax is paid before the second death
        expect(one.tax).toBe(150_000);
        expect(second && [figure(second, 'owned'), figure(second, 'debts')]).toEqual([1_000_000, -150_000]);
    });
});

describe('businesses, farms and pensions', () => {
    const estate = (over: Partial<EstateFile>, day = DAY): DeathEstimate => first({ people: [child('a')], ...over }, day);

    it('are free up to £2.5 million since April 2026, then for half', () => {
        const assets = [asset('firm', 2_000_000, { kind: 'business' }), asset('farm', 1_000_000, { kind: 'farmland' })];
        expect(figure(estate({ assets }), 'relief')).toBe(-2_750_000);
        expect(notes(estate({ assets }))).toContain('reliefCap');
        expect(figure(estate({ assets }, '2026-04-05'), 'relief')).toBe(-3_000_000);
        const aim = [asset('aim', 400_000, { kind: 'market_shares' })];
        expect(figure(estate({ assets: aim }), 'relief')).toBe(-200_000);
        expect(figure(estate({ assets: aim }, '2026-04-05'), 'relief')).toBe(-400_000);
    });

    it('count a pension from 6 April 2027', () => {
        const contracts = [{ id: 'sipp', kind: 'pension' as const, label: '', value: 425_000 }];
        const before = estate({ contracts }, '2027-04-05');
        expect([before.tax, received(before, 'a', 'pension')]).toEqual([0, 425_000]);
        expect(notes(before)).toContain('pensionsWillCount');
        const after = estate({ contracts }, '2027-04-06');
        expect([figure(after, 'pensions'), after.tax]).toEqual([425_000, 40_000]);
        // Still nothing for a spouse
        expect(estate({ contracts, union: 'married', partner }, '2027-04-06').tax).toBe(0);
    });

    it('leave life insurance written in trust out', () => {
        const estimate = estate({ contracts: [{ id: 'life', kind: 'life_insurance', label: '', value: 900_000 }] });
        expect([estimate.tax, received(estimate, 'a', 'lifeInsurance'), figure(estimate, 'outside')]).toEqual([0, 900_000, 900_000]);
    });

    it('take off debts, except those an insurance repays', () => {
        const estimate = estate({ assets: [asset('all', 500_000)], debts: [{ id: 'd', label: '', amount: 100_000 }, { id: 'e', label: '', amount: 50_000, insured: true }] });
        expect([figure(estimate, 'debts'), estimate.tax]).toEqual([-100_000, 30_000]);
        expect(notes(estate({ assets: [asset('all', 5)], debts: [{ id: 'd', label: '', amount: 100_000 }] }))).toContain('debtsExceed');
    });
});
