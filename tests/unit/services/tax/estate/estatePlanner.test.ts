/**
 * The plan of someone who said what they are ready to do (Epic E60 — TGLA-438). Between parents and children, what
 * leaves the taxed part of a French estate saves a fifth of itself.
 */
import { describe, expect, it } from 'vitest';
import type { EstateAims, EstateFile, EstateSide } from '../../../../../src/services/tax/estate/estate';
import { planEstate, type EstatePlan } from '../../../../../src/services/tax/estate/estatePlanner';
import { compareSavings } from '../../../../../src/services/tax/estate/estateSavings';
import { getJurisdiction, type JurisdictionId } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile, worth } from './estateFiles';

const plan = (aims: EstateAims, over: Partial<EstateFile>, { side = 'main', day = DAY, country = 'FR' }: { side?: EstateSide; day?: string; country?: JurisdictionId } = {}): EstatePlan | null =>
    planEstate(getJurisdiction(country).estate, estateFile({ jurisdiction: country, ...over, aims: { keep: 0, ...aims } }), side, day);
const idsOf = (found: EstatePlan | null): string[] => found?.steps.map(({ id }) => id) ?? [];
const whyNot = (found: EstatePlan | null): Record<string, string> => Object.fromEntries(found?.leftOut.map(({ saving: { id }, why }) => [id, why]) ?? []);

const SIXTY = { birthDate: '1966-05-12' };
const partner = { name: 'Camille', birthDate: '1964-02-01' };
const saver = { main: SIXTY, people: [child('a')], assets: worth(600_000) };

describe('the plan of an estate', () => {
    it('waits for the answers it depends on', () => {
        expect(plan({}, saver)).toBeNull();
        expect(plan({ effort: 'alone' }, saver)).toBeNull();
        expect(plan({ giving: 'nothing' }, saver)).toBeNull();
        expect(plan({ effort: 'alone', giving: 'nothing', keep: undefined }, saver)).not.toBeNull();
    });

    it('gives no money away before knowing what they keep', () => {
        expect(plan({ effort: 'alone', giving: 'for_good', keep: undefined }, saver)).toBeNull();
        // Nothing is given but a home, whose use is kept
        expect(plan({ effort: 'professional', giving: 'keep_use', keep: undefined }, saver)).not.toBeNull();
    });

    it('adds up steps that each take the others into account', () => {
        const found = plan({ effort: 'alone', giving: 'for_good' }, saver);
        // Of 600,000: 152,500 insured, 100,000 given and forgotten, 31,865 given as family cash
        expect(found?.steps.map(({ id, tax }) => [id, tax?.saving])).toEqual([['insuranceEarly', 30_500], ['allowance', 20_000], ['familyCash', 6_373]]);
        expect(found).toMatchObject({ today: 98_194, then: 41_321, after: { count: 15, unit: 'years' }, fees: 0 });
        // In a year the gift still takes its place in the allowance: 20,000 more
        expect(found?.soon).toBe(61_321);
        // The tax beside each step is the one of the day the whole plan counts, even for what counts at once
        expect(found?.steps.map(({ taxIn }) => taxIn)).toEqual(Array(3).fill({ count: 15, unit: 'years' }));
        expect(plan({ effort: 'alone', giving: 'nothing' }, saver)?.steps[0]).not.toHaveProperty('taxIn');
    });

    it('goes on from what the former steps left, the tax paid for them included', () => {
        const over = { main: { birthDate: '1950-05-12' }, people: [child('a')], assets: [asset('home', 600_000, { kind: 'home' }), asset('cash', 500_000)] };
        const found = plan({ effort: 'professional', giving: 'keep_use' }, over);
        expect(found?.cost).toBeGreaterThan(0);
        expect(idsOf(found).at(-1)).toBe('inventory');
        /** What each step starts from, and what the ones before it left */
        const chain = ({ without, steps }: EstatePlan): Array<Array<number | undefined>> => {
            const taxes = steps.map(({ tax }) => tax);
            return [taxes.map(tax => tax?.before), [without, ...taxes.slice(0, -1).map(tax => tax?.after)]];
        };
        const [starts, lefts] = chain(found as EstatePlan);
        expect(starts).toEqual(lefts);
        // Here the insurance is worked out last, on what the gifts of both homes leave, and shown first
        const rich = { main: { birthDate: '1962-05-12' }, people: [child('a'), child('b')], assets: [asset('cash', 370_000), asset('home', 450_000, { kind: 'home' }), asset('flat', 450_000, { kind: 'property' }), asset('shares', 180_000, { kind: 'investments' })] };
        const easiest = plan({ effort: 'professional', giving: 'keep_use', keep: 30_000 }, rich) as EstatePlan;
        expect(idsOf(easiest).slice(0, 3)).toEqual(['insuranceEarly', 'bare', 'bare']);
        const [before, left] = chain(easiest);
        expect(before).toEqual(left);
        expect(easiest.steps[2].tax?.after).toBe(easiest.then);
    });

    it('is set beside the tax without it by then, which older gifts can lower on their own', () => {
        const found = plan({ effort: 'alone', giving: 'for_good' }, { ...saver, gifts: [{ id: 'g', personId: 'a', date: '2016-01-01', amount: 50_000 }] });
        expect(found?.steps.map(({ id, tax }) => [id, tax?.saving])).toEqual([['insuranceEarly', 30_500], ['allowance', 10_000], ['familyCash', 6_373]]);
        expect(found).toMatchObject({ today: 108_194, without: 98_194, then: 51_321, after: { count: 15, unit: 'years' } });
        expect(plan({ effort: 'alone', giving: 'for_good' }, saver)).toMatchObject({ today: 98_194, without: 98_194 });
    });

    it('shares out the same money between its steps', () => {
        const found = plan({ effort: 'alone', giving: 'for_good' }, { ...saver, assets: worth(200_000) });
        const spent = found?.steps.flatMap(({ given = [] }) => given.map(({ amount }) => amount)).reduce((sum, amount) => sum + amount, 0) ?? 0;
        expect(spent).toBeGreaterThan(0);
        expect(spent).toBeLessThanOrEqual(201_500);
        expect(found?.then).toBe(0);
    });

    it('starts with what is easiest', () => {
        const over = { ...saver, assets: [...worth(300_000), asset('flat', 300_000, { kind: 'property' }), asset('home', 400_000, { kind: 'home' })] };
        const efforts = plan({ effort: 'structure', giving: 'for_good' }, over)?.steps.map(({ effort }) => effort) ?? [];
        expect(new Set(efforts).size).toBeGreaterThan(1);
        expect(efforts).toEqual([...efforts].sort((one, other) => ['alone', 'professional', 'structure'].indexOf(one) - ['alone', 'professional', 'structure'].indexOf(other)));
    });

    it('tells what is worth knowing about what they have today, whatever its steps already use', () => {
        const gained = [asset('shares', 300_000, { kind: 'investments', gain: 120_000 }), asset('coins', 50_000, { kind: 'crypto', gain: 40_000 }), asset('furniture', 0, { kind: 'movables' })];
        const found = plan({ effort: 'alone', giving: 'for_good' }, { ...saver, assets: gained });
        // The gift takes the whole allowance: giving what gained the most, rather than the money of its sale, is how to do it
        expect(idsOf(found)).toEqual(['allowance', 'giveGains', 'coinKeys']);
        expect(found?.steps[1]).toMatchObject({ here: { amount: 100_000, gain: 60_000 }, avoids: 18_840 });
    });

    it('leaves for later what is only decided once the death has happened, but not what is better done before', () => {
        const heir = { people: [child('a')], assets: [asset('firm', 800_000, { kind: 'business' })] };
        const found = plan({ effort: 'structure', giving: 'nothing' }, heir);
        expect(idsOf(found)).toContain('business');
        expect([...idsOf(found), ...Object.keys(whyNot(found))]).not.toContain('payLater');
        expect(Object.keys(whyNot(plan({ effort: 'alone', giving: 'nothing' }, heir)))).not.toContain('payLater');
    });
});

describe('what the answers leave out', () => {
    const owner = { ...saver, assets: [...worth(300_000), asset('flat', 300_000, { kind: 'property' })] };

    it('is what takes more effort, or means giving more', () => {
        const found = plan({ effort: 'alone', giving: 'nothing' }, owner);
        expect(idsOf(found)).toEqual(['insuranceEarly']);
        expect(whyNot(found)).toMatchObject({ allowance: 'giving', familyCash: 'giving', bare: 'effort', company: 'effort' });
        expect(whyNot(plan({ effort: 'professional', giving: 'nothing' }, owner))).toMatchObject({ bare: 'giving', company: 'effort' });
        expect(whyNot(plan({ effort: 'structure', giving: 'keep_use' }, owner))).toMatchObject({ allowance: 'giving' });
    });

    it('says what each could save alone, the most useful first', () => {
        const savings = plan({ effort: 'alone', giving: 'nothing' }, owner)?.leftOut.map(({ saving }) => saving.tax?.saving ?? 0) ?? [];
        expect(savings[0]).toBeGreaterThan(0);
        expect(savings).toEqual([...savings].sort((one, other) => other - one));
    });

    it('never counts on a law before its first day', () => {
        const found = plan({ effort: 'structure', giving: 'for_good' }, saver, { day: '2026-12-30' });
        expect(idsOf(found)).not.toContain('reducedGift');
        expect(whyNot(found)).toMatchObject({ reducedGift: 'pending' });
        expect(idsOf(plan({ effort: 'alone', giving: 'for_good' }, saver, { day: '2027-01-01' }))).toEqual(['insuranceEarly', 'reducedGift', 'allowance', 'familyCash']);
    });

    it('is a deed that costs more than it saves', () => {
        // 1,894 of tax on a flat worth 120,000, and 2,548 for the deed that gives it
        const found = plan({ effort: 'professional', giving: 'keep_use' }, { people: [child('a')], assets: [asset('flat', 120_000, { kind: 'property' }), asset('furniture', 0, { kind: 'movables' })] });
        expect(idsOf(found)).toEqual([]);
        expect(whyNot(found)).toEqual({ bare: 'fees', company: 'effort' });
    });

    it('is a meeting that costs more than it saves', () => {
        // Without an inventory, furniture counts for a twentieth of the estate: 255 of tax on 5,100
        const inventoried = (amount: number): Record<string, string> => whyNot(plan({ effort: 'professional', giving: 'nothing' }, { people: [child('a')], assets: [asset('flat', amount, { kind: 'property' })] }));
        expect(inventoried(102_000)).toMatchObject({ inventory: 'fees' });
        expect(inventoried(400_000)).not.toHaveProperty('inventory');
    });

    it('is money they keep', () => {
        const kept = plan({ effort: 'alone', giving: 'for_good', keep: 700_000 }, saver);
        expect(idsOf(kept)).toEqual([]);
        expect(whyNot(kept)).toMatchObject({ allowance: 'keep', familyCash: 'keep', insuranceEarly: 'keep' });
        // Each at what it would save without that
        expect(kept?.leftOut.find(({ saving }) => saving.id === 'insuranceEarly')?.saving.tax?.saving).toBe(30_500);
    });

    it('is what the other steps already do, those that give nothing away first', () => {
        const found = plan({ effort: 'alone', giving: 'for_good' }, { ...saver, assets: worth(200_000) });
        expect(idsOf(found)).toEqual(['insuranceEarly']);
        expect(whyNot(found)).toMatchObject({ allowance: 'covered', familyCash: 'covered' });
    });
});

describe('the deeds of a plan', () => {
    it('are counted apart from the tax', () => {
        const over = { people: [child('a')], assets: [asset('flat', 300_000, { kind: 'property' }), asset('furniture', 0, { kind: 'movables' })] };
        expect(plan({ effort: 'professional', giving: 'keep_use' }, over)).toMatchObject({ steps: [{ id: 'bare', about: ['flat'] }], today: 37_894, then: 14_194, fees: 5_475 });
    });

    it('can give two homes, one after the other', () => {
        const over = { main: { birthDate: '1946-05-12' }, people: [child('a'), child('b')], assets: [asset('flat', 400_000, { kind: 'property' }), asset('home', 500_000, { kind: 'home' })] };
        expect(plan({ effort: 'professional', giving: 'keep_use' }, over)?.steps.filter(({ id }) => id === 'bare').flatMap(({ about }) => about).sort()).toEqual(['flat', 'home']);
    });
});

describe('someone with several properties', () => {
    const flat = (id: string, value: number) => asset(id, value, { kind: 'property' });
    const landlord = (flats: number, value: number): Partial<EstateFile> =>
        ({ main: SIXTY, people: [child('a'), child('b')], assets: [...Array.from({ length: flats }, (_, index) => flat(`flat${index}`, value)), asset('furniture', 0, { kind: 'movables' })] });

    it('is not sent to create a company for what a gift does better', () => {
        const found = plan({ effort: 'structure', giving: 'for_good' }, landlord(1, 300_000));
        expect(idsOf(found)).toEqual(['bare']);
        expect(whyNot(found)).toEqual({ company: 'covered' });
    });

    it('is told to create one only when it is worth its papers', () => {
        // 500 of tax on what is above two allowances
        const small = plan({ effort: 'structure', giving: 'keep_use' }, landlord(1, 220_000));
        expect(whyNot(small)).toMatchObject({ company: 'fees' });
    });

    it('is not sent to create one when gifts of the same homes leave less to pay, whenever the death comes', () => {
        const over = { main: { birthDate: '1972-05-12' }, people: [child('a'), child('b')], assets: [asset('home', 300_000, { kind: 'home' }), flat('one', 200_000), flat('two', 200_000), asset('cash', 60_000)] };
        const found = plan({ effort: 'structure', giving: 'keep_use', keep: 30_000 }, over);
        expect(idsOf(found)).toEqual(['insuranceEarly', 'bare', 'bare', 'inventory']);
        // 125,000 given to each child costs 6,388; the last flat and the cash cost 48,000 more now, 4,388 with new allowances.
        // With the company: 74,388 now, and 30,776 in fifteen years
        expect(found).toMatchObject({ cost: 6_388, then: 54_388, after: { count: 3, unit: 'months' }, later: { in: { count: 15, unit: 'years' }, then: 10_776 } });
        expect(found?.leftOut.find(({ saving: { id } }) => id === 'company')?.why).toBe('covered');
    });
});

describe('the day of a death nobody knows', () => {
    const [cash, furniture] = worth(140_000);
    const owner = (birthDate: string): Partial<EstateFile> =>
        ({ main: { birthDate }, people: [child('a'), child('b')], assets: [cash, furniture, asset('home', 430_000, { kind: 'home' }), asset('flat', 160_000, { kind: 'property' })] });
    const homes = (found: EstatePlan | null): Array<string | undefined> => found?.steps.filter(({ id }) => id === 'bare').map(({ about }) => about?.[0]).sort() ?? [];

    it('keeps something for the allowance that comes back, for someone who will likely see it', () => {
        // Given now, the flat is taxed; left for fifteen years, it takes the new allowances
        const found = plan({ effort: 'professional', giving: 'keep_use' }, owner('1966-05-12'));
        expect(homes(found)).toEqual(['home']);
        expect(found?.leftOut.filter(({ saving: { id } }) => id === 'bare')).toMatchObject([{ saving: { about: ['flat'] }, why: 'soon' }]);
    });

    it('gives it now when they are too old to wait for it', () => {
        expect(homes(plan({ effort: 'professional', giving: 'keep_use' }, owner('1940-05-12')))).toEqual(['flat', 'home']);
    });

    it('does not count on what they would have to be a hundred to see', () => {
        const old = { ...saver, main: { birthDate: '1939-05-12' } };
        const found = plan({ effort: 'alone', giving: 'for_good' }, old);
        expect(idsOf(found)).not.toContain('allowance');
        expect(whyNot(found)).toMatchObject({ allowance: 'late' });
        expect(found?.after).toBeUndefined();
        expect(found).not.toHaveProperty('later');
        // Ten years younger, it costs nothing to try
        expect(idsOf(plan({ effort: 'alone', giving: 'for_good' }, { ...saver, main: { birthDate: '1949-05-12' } }))).toContain('allowance');
    });
});

describe('savings kept aside', () => {
    const given = (keep: number, id: string, over: Partial<EstateFile> = saver): number | undefined =>
        compareSavings(getJurisdiction('FR').estate, estateFile({ ...over, aims: { keep } }), 'main', DAY).find(saving => saving.id === id)?.given?.[0].amount;

    it('are never given, nor paid into a contract', () => {
        expect(given(0, 'insuranceEarly')).toBe(152_500);
        expect(given(551_500, 'insuranceEarly')).toBe(50_000);
        expect(given(551_500, 'allowance')).toBe(50_000);
        expect(given(700_000, 'allowance')).toBeUndefined();
    });

    it('leave investments to give', () => {
        const over = { ...saver, assets: [...worth(100_000), asset('shares', 300_000, { kind: 'investments' })] };
        expect(given(150_000, 'insuranceEarly', over)).toBeUndefined();
        expect(given(150_000, 'allowance', over)).toBe(100_000);
    });

    it('are shared between a couple like their money', () => {
        const couple = { ...saver, union: 'married' as const, partner, regime: 'separation' as const, assets: [asset('his', 60_000), asset('hers', 20_000, { holder: 'partner' }), asset('house', 900_000, { kind: 'property' })] };
        // Half of the 80,000 is kept: 30,000 and 10,000 are left to give
        expect(given(40_000, 'allowance', couple)).toBe(40_000);
    });
});

describe('what matters most to a couple', () => {
    const couple = { ...saver, union: 'married' as const, partner, regime: 'separation' as const };

    it('is the least tax, unless they say otherwise', () => {
        const found = plan({ effort: 'professional', giving: 'for_good' }, couple);
        expect(idsOf(found)).toContain('allowance');
        expect(idsOf(found)).not.toContain('universal');
        expect(found?.partner?.after).toBeLessThan(found?.partner?.before ?? 0);
    });

    it('is what the partner has left when they say so: nothing in the plan leaves them less', () => {
        const found = plan({ effort: 'professional', giving: 'for_good', first: 'partner' }, couple);
        // At 62: a quarter outright, and the use of the rest worth 40 %
        expect(found?.steps[0]).toMatchObject({ id: 'spouseDeed', choice: 'quarter_and_usufruct' });
        expect(found?.partner).toEqual({ before: 240_000, after: 330_000 });
        expect(whyNot(found)).toMatchObject({ allowance: 'partner', insuranceEarly: 'partner', universal: 'effort' });
        // Another marriage contract leaves them everything, and makes the deed useless; the children pay for it
        const all = plan({ effort: 'structure', giving: 'for_good', first: 'partner' }, couple);
        expect(idsOf(all)).toEqual(['universal']);
        expect(all?.partner).toEqual({ before: 240_000, after: 601_500 });
        expect(all?.then).toBeGreaterThan(found?.then ?? 0);
        expect(whyNot(all)).not.toHaveProperty('spouseDeed');
        // Alone, only what the law lets them choose
        expect(idsOf(plan({ effort: 'alone', giving: 'nothing', first: 'partner' }, couple))).toEqual([]);
    });

    it('decides what a deed leaves the partner', () => {
        // The spouse already has a million, taxed up to 40 % when they die: for the least tax, nothing more outright
        const over = { ...couple, assets: [...worth(150_000), asset('hers', 1_000_000, { holder: 'partner' })], wishes: { main: { partner: 'quarter' as const } } };
        const chosen = (first: EstateAims['first']): Array<[string, string | undefined]> =>
            compareSavings(getJurisdiction('FR').estate, estateFile({ ...over, aims: { first } }), 'main', DAY).filter(({ topic, id }) => topic === 'partner' && id !== 'universal').map(({ id, choice }) => [id, choice]);
        expect(chosen('tax')).toEqual([['spouseShare', 'usufruct']]);
        // At 62, a quarter outright and the use of the rest is worth 55 %, the use of everything 40 %
        expect(chosen('partner')).toEqual(expect.arrayContaining([['spouseDeed', 'quarter_and_usufruct'], ['spouseShare', 'usufruct']]));
    });

    it('is never someone the law leaves with nothing, as long as it costs no tax', () => {
        const pacs = { people: [child('a')], union: 'civil_partnership' as const, partner, assets: worth(50_000) };
        expect(plan({ effort: 'alone', giving: 'nothing' }, pacs)).toMatchObject({ steps: [{ id: 'civilWill' }], today: 0, then: 0, partner: { before: 0, after: 25_000 } });
    });

    it('says when protecting them would cost more tax', () => {
        // The partner has a million already: what they receive outright is taxed at 30 % when they die
        const rich = { people: [child('a')], union: 'civil_partnership' as const, partner, assets: [...worth(120_000), asset('hers', 1_000_000, { holder: 'partner' })] };
        expect(whyNot(plan({ effort: 'alone', giving: 'nothing' }, rich))).toMatchObject({ civilWill: 'tax' });
    });

    it('protects someone the law does not know before anything else', () => {
        const over = { ...saver, union: 'cohabiting' as const, partner };
        expect(idsOf(plan({ effort: 'professional', giving: 'nothing', first: 'partner' }, over))[0]).toBe('union');
    });
});

describe('a plan in the United Kingdom', () => {
    it('counts gifts out after seven years, and in until then', () => {
        const over = { people: [child('a')], assets: [asset('cash', 700_000)] };
        const found = plan({ effort: 'alone', giving: 'for_good', keep: 325_000 }, over, { country: 'UK' });
        expect(found).toMatchObject({ today: 150_000, then: 0, after: { count: 7, unit: 'years' } });
        expect(found?.soon).toBeGreaterThan(140_000);
        expect(idsOf(found)).toEqual(expect.arrayContaining(['sevenYears', 'incomeGifts']));
    });

    it('is set beside what a death will cost by then, unused pensions included', () => {
        const over = { people: [child('a')], assets: [asset('cash', 500_000)], contracts: [{ id: 'p', kind: 'pension' as const, label: '', value: 200_000 }] };
        expect(plan({ effort: 'alone', giving: 'for_good' }, over, { country: 'UK' })).toMatchObject({ today: 70_000, without: 150_000, then: 0, after: { count: 7, unit: 'years' } });
    });

    it('gives properties to let as well when money is not enough, no more than the tax asks for', () => {
        // 1,300,000: 800,000 above the threshold and the band of the home
        const lets = ['one', 'two', 'three', 'four'].map(id => asset(id, 200_000, { kind: 'property', gain: 53_000 }));
        const over = { people: [child('a')], assets: [asset('home', 400_000, { kind: 'home' }), asset('cash', 100_000), ...lets] };
        const giving = { giving: 'for_good', keep: 60_000 } as const;
        const found = plan({ effort: 'professional', ...giving }, over, { country: 'UK' });
        // 24 % of the 212,000 they have gained, less the 3,000 without tax: once a year, not for each of them
        expect(found).toMatchObject({ today: 320_000, without: 320_000, then: 50_160, cost: 50_160, after: { count: 7, unit: 'years' } });
        expect(found?.steps.filter(({ id }) => id === 'letGift').map(({ about }) => about?.[0]).sort()).toEqual(['four', 'one', 'three', 'two']);
        expect(whyNot(plan({ effort: 'alone', ...giving }, over, { country: 'UK' }))).toMatchObject({ letGift: 'effort' });
    });

    it('says to keep what has gained only of what its steps leave: never of what it gives away', () => {
        const lets = ['one', 'two', 'three', 'four'].map(id => asset(id, 200_000, { kind: 'property', gain: 53_000 }));
        const landlord = (of: EstateFile['assets'], effort: EstateAims['effort'] = 'professional'): EstatePlan | null =>
            plan({ effort, giving: 'for_good', keep: 60_000 }, { people: [child('a')], assets: [asset('home', 400_000, { kind: 'home' }), ...of] }, { country: 'UK' });
        const keeping = (found: EstatePlan | null): unknown => found?.steps.find(({ id }) => id === 'keepGains');
        // All of them are given: keeping them would cost more tax than it avoids
        const all = landlord([asset('cash', 100_000), ...lets]);
        expect(keeping(all)).toBeUndefined();
        expect(whyNot(all)).toMatchObject({ keepGains: 'tax' });
        // Three are enough here, and the fourth is better kept
        const most = landlord(lets.map(({ gain: _gain, ...held }, index) => ({ ...held, value: index === 3 ? 100_000 : 200_000, gain: 53_000 })));
        expect(most?.steps.filter(({ id }) => id === 'letGift').map(({ about }) => about?.[0]).sort()).toEqual(['one', 'three', 'two']);
        expect(keeping(most)).toMatchObject({ here: { gain: 53_000 }, avoids: 12_720 });
        // And all four when the plan gives none
        expect(keeping(landlord(lets, 'alone'))).toMatchObject({ here: { gain: 212_000 }, avoids: 50_160 });
    });

    it('keeps what can only be explained for the end of its level', () => {
        const over = { people: [child('a')], assets: [asset('home', 400_000, { kind: 'home' }), asset('cash', 300_000)], contracts: [{ id: 'p', kind: 'pension' as const, label: '', value: 200_000 }] };
        const steps = plan({ effort: 'professional', giving: 'for_good' }, over, { country: 'UK' })?.steps ?? [];
        const alone = steps.filter(({ effort }) => effort === 'alone').map(({ tax }) => tax !== undefined);
        expect(alone).toEqual([...alone].sort((one, other) => Number(other) - Number(one)));
        expect(alone).toContain(false);
    });
});
