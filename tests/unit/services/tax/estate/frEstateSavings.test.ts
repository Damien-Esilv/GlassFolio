/**
 * Ways to pay less on an estate in France (Epic E60 — TGLA-434). Above 15,932, the scale between parents and children
 * takes 20 %: what leaves the taxed part of an estate saves a fifth of itself.
 */
import { describe, expect, it } from 'vitest';
import { estimateEstate, PARTNER, totalTax, type EstateFile, type EstateSide, type PartnerChoice } from '../../../../../src/services/tax/estate/estate';
import { compareSavings, workOut, type EstateSaving } from '../../../../../src/services/tax/estate/estateSavings';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile, person, worth } from './estateFiles';

const spec = getJurisdiction('FR').estate;
const savings = (over: Partial<EstateFile>, side: EstateSide = 'main', day = DAY): EstateSaving[] => compareSavings(spec, estateFile(over), side, day);
const saving = (id: string, over: Partial<EstateFile>, side?: EstateSide): EstateSaving | undefined => savings(over, side).find(item => item.id === id);
const partner = { name: 'Camille', birthDate: '1964-02-01' };
const SIXTY = { birthDate: '1966-05-12' };

describe('giving in France', () => {
    it('uses the allowance, which comes back for the estate once fifteen years have passed', () => {
        expect(saving('allowance', { people: [child('a')], assets: worth(300_000) })).toMatchObject({
            given: [{ personId: 'a', amount: 100_000 }], after: { count: 15, unit: 'years' }, tax: { before: 38_194, after: 18_194, saving: 20_000 },
        });
    });

    it('counts what earlier gifts used of it', () => {
        const gifts = [{ id: 'g', personId: 'a', date: '2020-01-01', amount: 40_000 }];
        expect(saving('allowance', { people: [child('a')], assets: worth(300_000), gifts })).toMatchObject({ given: [{ personId: 'a', amount: 60_000 }], tax: { saving: 12_000 } });
    });

    it('sets it beside the tax without it by then, when older gifts are forgotten too', () => {
        const over = { people: [child('a')], assets: worth(600_000) };
        const made = (id: string, date: string, amount: number) => ({ id, personId: 'a', date, amount });
        // 108,194 today: with or without a new gift, the older one is forgotten fifteen years from now
        expect(saving('allowance', { ...over, gifts: [made('g', '2016-01-01', 50_000)] })).toMatchObject({ given: [{ personId: 'a', amount: 50_000 }], tax: { before: 98_194, after: 88_194, saving: 10_000 } });
        // It does not change what the older ones paid either
        expect(saving('allowance', { ...over, gifts: [made('g', '2011-07-01', 30_000), made('h', '2020-01-01', 30_000)] })).toMatchObject({ given: [{ personId: 'a', amount: 40_000 }], tax: { saving: 8_000 } });
    });

    it('sees both at the ages they will have by then', () => {
        // What the spouse has the use of is worth less fifteen years from now: the child is taxed on more of it
        const file = estateFile({ union: 'married', regime: 'separation', partner, people: [child('a')], assets: worth(900_000), wishes: { main: { partner: 'usufruct' } } });
        const taxOn = (day: string): number => totalTax(estimateEstate(spec, file, 'main', day));
        expect(taxOn('2041-06-15')).toBeGreaterThan(taxOn(DAY));
        expect(saving('allowance', file)?.tax?.before).toBe(taxOn('2041-06-15'));
    });

    it('gives no more than the money and investments there are, once other debts are paid', () => {
        const over = { people: [child('a'), child('b')], assets: [asset('house', 900_000, { kind: 'property' }), asset('cash', 60_000), asset('shares', 60_000, { kind: 'investments' })], debts: [{ id: 'd', label: '', amount: 20_000 }] };
        expect(saving('allowance', over)?.given).toEqual([{ personId: 'a', amount: 50_000 }, { personId: 'b', amount: 50_000 }]);
        expect(saving('allowance', { people: [child('a')], assets: [asset('house', 900_000, { kind: 'property' })] })).toBeUndefined();
    });

    it('gives all there is, to the euro, when it is shared between three', () => {
        const over = { people: [child('a'), child('b'), child('c')], assets: [asset('house', 900_000, { kind: 'property' }), asset('cash', 50_000)] };
        expect(saving('allowance', over)?.given).toEqual([{ personId: 'a', amount: 16_667 }, { personId: 'b', amount: 16_667 }, { personId: 'c', amount: 16_666 }]);
    });

    it('counts coins and what a plan holds among what can be given', () => {
        const over = { people: [child('a')], assets: [asset('house', 900_000, { kind: 'property' }), asset('coins', 30_000, { kind: 'crypto' }), asset('pea', 40_000, { kind: 'tax_free' })] };
        expect(saving('allowance', over)?.given).toEqual([{ personId: 'a', amount: 70_000 }]);
    });

    it('lets both parents give, each their own part', () => {
        const couple = { union: 'married' as const, partner, people: [child('a')], assets: worth(900_000) };
        expect(saving('allowance', { ...couple, regime: 'community' })?.given).toEqual([{ personId: 'a', amount: 200_000 }]);
        expect(saving('allowance', { ...couple, regime: 'universal' })?.given).toEqual([{ personId: 'a', amount: 200_000 }]);
        expect(saving('allowance', { ...couple, regime: 'separation' })?.given).toEqual([{ personId: 'a', amount: 100_000 }]);
    });

    it('adds the family gift of money, which counts at once', () => {
        const over = { people: [child('a', { birthDate: '1990-01-01' })], assets: worth(300_000) };
        const found = saving('familyCash', over);
        expect(found).toMatchObject({ given: [{ personId: 'a', amount: 31_865 }], tax: { before: 38_194, after: 31_821, saving: 6_373 } });
        expect(found).not.toHaveProperty('after');
        // Under age, given already, or given by someone of eighty
        expect(saving('familyCash', { ...over, people: [child('a', { birthDate: '2015-01-01' })] })).toBeUndefined();
        expect(saving('familyCash', { ...over, gifts: [{ id: 'g', personId: 'a', date: '2020-01-01', amount: 31_865, familyCash: true }] })).toBeUndefined();
        expect(saving('familyCash', { ...over, main: { birthDate: '1940-01-01' } })).toBeUndefined();
        // Money only
        expect(saving('familyCash', { ...over, assets: [asset('shares', 300_000, { kind: 'investments' })] })).toBeUndefined();
    });

    it('goes to nieces and nephews only when there are no children', () => {
        const niece = person('n', 'niece_nephew', { parentId: 's' });
        expect(saving('familyCash', { people: [person('s', 'sibling'), niece], assets: worth(300_000) })?.given).toEqual([{ personId: 'n', amount: 31_865 }]);
        expect(saving('familyCash', { people: [child('a'), person('s', 'sibling'), niece], assets: worth(300_000) })?.given).toEqual([{ personId: 'a', amount: 31_865 }]);
    });

    it('skips a generation, with an allowance of their own', () => {
        const over = { people: [child('a'), person('g', 'grandchild', { parentId: 'a' })], assets: worth(300_000) };
        const found = saving('grandchildren', over);
        expect(found).toMatchObject({ given: [{ personId: 'g', amount: 31_865 }], tax: { saving: 6_373 } });
        expect(found).not.toHaveProperty('after');
    });

    it('gives a home but keeps its use: only a part of its value counts, and nothing more at the death', () => {
        const over = { people: [child('a')], assets: [asset('flat', 300_000, { kind: 'home' }), asset('furniture', 0, { kind: 'movables' })] };
        // 70 years old: the bare ownership is worth 60 %, 80,000 above the allowance
        expect(saving('bare', over)).toMatchObject({
            about: ['flat'], here: { value: 180_000 }, given: [{ personId: 'a', amount: 180_000 }], after: { count: 3, unit: 'months' }, cost: 14_194, tax: { before: 37_894, after: 14_194, saving: 23_700 },
            // The notaire on 300,000 (4,189.15), then the land taxes on the 180,000 given (1,285.60)
            fees: 5_475,
        });
        expect(saving('bare', { ...over, main: {} })).toBeUndefined();
        // Who gives can pay the duties: it is no gift, and this money leaves the estate too (7,161 on 35,806 instead of 10,000 on 50,000)
        expect(saving('bare', { ...over, assets: [...over.assets, asset('cash', 51_500)] })).toMatchObject({ cost: 14_194, tax: { before: 48_194, after: 21_355, saving: 26_839 } });
    });

    it('gives it to the heir the will leaves it to, and leaves it alone when it is for someone else', () => {
        const over = { people: [child('a'), child('b'), person('f', 'friend')], assets: [asset('flat', 300_000, { kind: 'home' }), asset('furniture', 0, { kind: 'movables' })] };
        const willed = (personId: string): Partial<EstateFile> => ({ ...over, wishes: { main: { legacies: [{ id: 'l', personId, assetId: 'flat' }] } } });
        // The same 80,000 above the allowance as an only child; the will says nothing of it any more
        expect(saving('bare', willed('a'))).toMatchObject({ given: [{ personId: 'a', amount: 180_000 }], cost: 14_194, tax: { after: 14_194 } });
        expect(saving('bare', willed('f'))).toBeUndefined();
    });
});

describe('investments, coins and plans in France', () => {
    const shares = asset('shares', 200_000, { kind: 'investments', gain: 80_000 });
    const coins = asset('coins', 50_000, { kind: 'crypto', gain: 40_000 });

    it('wipes out the tax on the gain of what is given without being sold first, what gained the most first', () => {
        // Within the allowance of 100,000: the coins, then a quarter of the shares; 31.4 % on 60,000
        const found = saving('giveGains', { people: [child('a')], assets: [asset('cash', 100_000), shares, coins] });
        expect(found).toMatchObject({ here: { amount: 100_000, gain: 60_000 }, avoids: 18_840 });
        expect(found).not.toHaveProperty('tax');
        // A plan has to be closed first, and nothing is wiped out without a gain
        expect(saving('giveGains', { people: [child('a')], assets: [{ ...shares, kind: 'tax_free' }] })).toBeUndefined();
        expect(saving('giveGains', { people: [child('a')], assets: worth(300_000) })).toBeUndefined();
    });

    it('pays a debt with what is the least worth giving, not with what gained the most', () => {
        const [old, recent] = [asset('old', 50_000, { kind: 'investments', gain: 25_000 }), asset('recent', 50_000, { kind: 'investments' })];
        expect(saving('giveGains', { people: [child('a')], assets: [recent, old], debts: [{ id: 'car', label: '', amount: 30_000 }] })).toMatchObject({ here: { amount: 70_000, gain: 25_000 } });
    });

    it('gives investments but keeps their income, with a deed that costs less than for a home', () => {
        const over = { people: [child('a')], assets: [asset('shares', 300_000, { kind: 'investments' }), asset('furniture', 0, { kind: 'movables' })] };
        expect(saving('barePortfolio', over)).toMatchObject({
            about: ['shares'], here: { value: 180_000 }, after: { count: 3, unit: 'months' }, cost: 14_194, fees: 2_012, tax: { before: 37_894, after: 14_194, saving: 23_700 },
        });
        expect(savings({ ...over, assets: [coins, { ...shares, kind: 'tax_free' }] }).map(({ id }) => id)).not.toContain('barePortfolio');
    });

    it('says how much would be lost with the keys of the coins', () => {
        expect(saving('coinKeys', { people: [child('a')], assets: [coins] })).toMatchObject({ here: { amount: 50_000 } });
        expect(saving('coinKeys', { people: [child('a')], assets: [shares] })).toBeUndefined();
    });
});

describe('a business, land and woods in France', () => {
    const firm = asset('firm', 1_000_000, { kind: 'business' });
    const alone = (one: EstateFile['assets'][number], over: Partial<EstateFile> = {}): Partial<EstateFile> => ({ people: [child('a')], assets: [...worth(0), one], ...over });

    it('taxes a quarter of a business once the family commits to keeping it: at most, as it depends on what they sign', () => {
        expect(saving('business', alone(firm))).toMatchObject({ about: ['firm'], upTo: true, tax: { before: 212_962, after: 28_194, saving: 184_768 } });
        expect(saving('business', alone({ ...firm, committed: true }))).toBeUndefined();
    });

    it('halves what is left when it is given outright before seventy', () => {
        // A quarter of a million, less the allowance: 28,194, halved
        expect(saving('businessGift', alone(firm, { main: SIXTY }))).toMatchObject({
            about: ['firm'], given: [{ personId: 'a', amount: 1_000_000 }], cost: 14_097, fees: 6_037, upTo: true, tax: { before: 212_962, after: 14_097, saving: 198_865 },
        });
        expect(saving('businessGift', alone(firm))).toBeUndefined();
        expect(saving('businessGift', alone(firm, { main: {} }))).toBeUndefined();
    });

    it('takes three quarters off land let for long, up to a limit for each one, and off woods managed for long', () => {
        expect(saving('lease', alone(asset('land', 620_000, { kind: 'farmland' })))).toMatchObject({ about: ['land'], upTo: true, tax: { before: 102_194, after: 10_194, saving: 92_000 } });
        expect(saving('forest', alone(asset('wood', 400_000, { kind: 'woodland' })))).toMatchObject({ about: ['wood'], upTo: true, tax: { before: 58_194, after: 0, saving: 58_194 } });
    });

    it('offers nothing for a year whose rules are not known here', () => {
        const ids = savings(alone(firm, { main: SIXTY }), 'main', '2025-06-15').map(({ id }) => id);
        expect(ids).not.toEqual(expect.arrayContaining(['business']));
        expect(ids).not.toEqual(expect.arrayContaining(['businessGift']));
    });
});

describe('paying in several times in France', () => {
    it('spreads the tax over a year, or over three when half of the estate is hard to sell', () => {
        expect(saving('payLater', { people: [child('a')], assets: worth(300_000) })).toMatchObject({ here: { each: 12_731, count: 3, years: 1 } });
        // 5 % of furniture comes on top: 943,500 taxed, 167,094 of duties
        expect(saving('payLater', { people: [child('a')], assets: [asset('house', 900_000, { kind: 'property' })] })).toMatchObject({ here: { count: 7, years: 3 } });
        expect(saving('payLater', { people: [child('a')], assets: worth(50_000) })).toBeUndefined();
    });
});

describe('what the partner has left', () => {
    it('is what was theirs, less what they give, and what they receive', () => {
        const over = { union: 'married' as const, partner, regime: 'separation' as const, people: [child('a'), child('b')], assets: [...worth(300_000), asset('hers', 500_000, { holder: 'partner' })] };
        // The use of the estate is worth 30 % at 77, fifteen years from now: 90,000, or 30,000 once each parent has given 200,000
        expect(saving('allowance', over)?.partner).toEqual({ before: 590_000, after: 330_000 });
    });
});

describe('gifts of money at a reduced rate, in 2027', () => {
    const over = { people: [child('a')], assets: worth(600_000) };

    it('taxes them at 6 %, and leaves the allowance and the scale as they were', () => {
        const found = savings(over, 'main', '2026-12-30').find(({ id }) => id === 'reducedGift');
        // Who gives pays the 9,000 too: they are not in the estate any more
        expect(found).toMatchObject({ given: [{ personId: 'a', amount: 150_000 }], cost: 9_000, tax: { before: 98_194, after: 75_394, saving: 22_800 }, period: { pending: true } });
        expect(found?.after).toBeUndefined();
    });

    it('is for descendants of age, from both parents, and only while it lasts', () => {
        const couple = { ...over, union: 'married' as const, partner, regime: 'community' as const, people: [child('a'), child('b', { birthDate: '2015-01-01' })], assets: worth(1_000_000) };
        expect(savings(couple, 'main', '2027-03-01').find(({ id }) => id === 'reducedGift')?.given).toEqual([{ personId: 'a', amount: 300_000 }]);
        expect(savings(over, 'main', '2028-01-01').map(({ id }) => id)).not.toContain('reducedGift');
        // The tax comes out of the same money
        const short = [asset('flat', 500_000, { kind: 'property' }), asset('cash', 106_000), asset('furniture', 0, { kind: 'movables' })];
        expect(savings({ ...over, assets: short }, 'main', '2027-03-01').find(({ id }) => id === 'reducedGift')).toMatchObject({ given: [{ personId: 'a', amount: 100_000 }], cost: 6_000 });
    });
});

describe('a company for the properties (SCI)', () => {
    const flats = { people: [child('a'), child('b')], assets: [asset('flat', 400_000, { kind: 'property' }), asset('studio', 200_000, { kind: 'property' }), asset('furniture', 0, { kind: 'movables' })] };

    it('gives shares within the allowances, which come back after fifteen years, when there is no money to give', () => {
        expect(saving('allowance', flats)).toBeUndefined();
        // 598,500 € between two: 100,000 € each leaves the estate, taxed at 20 %
        expect(saving('company', flats)).toMatchObject({
            given: [{ personId: 'a', amount: 100_000 }, { personId: 'b', amount: 100_000 }], after: { count: 15, unit: 'years' }, tax: { before: 76_088, after: 36_088, saving: 40_000 },
        });
    });

    it('gives no more than what is left once the loans of the properties are paid', () => {
        const over = { ...flats, assets: [...flats.assets, asset('cash', 400_000)], debts: [{ id: 'loan', label: '', amount: 450_000, assetId: 'flat' }] };
        expect(saving('company', over)).toMatchObject({ given: [{ personId: 'a', amount: 75_000 }, { personId: 'b', amount: 75_000 }], tax: { before: 66_088, after: 36_088 } });
    });

    it('leaves the loans to who pays them: a company that takes one over is taxed on it', () => {
        const file = estateFile({ ...flats, debts: [{ id: 'loan', label: '', amount: 100_000, assetId: 'flat' }] });
        const { file: then } = workOut(spec, file, 'main', DAY).find(({ id }) => id === 'company') ?? {};
        expect(then?.debts).toEqual(file.debts);
        expect(then?.assets.find(({ id }) => id === 'company-main')?.value).toBe(400_000);
        expect(spec.ways(DAY).find(({ id }) => id === 'company')?.params).toMatchObject({ loanRate: 0.05 });
    });

    it('leaves the main home out, and what a will gives to someone', () => {
        expect(saving('company', { ...flats, assets: [asset('home', 900_000, { kind: 'home' })] })).toBeUndefined();
        const willed = { ...flats, people: [...flats.people, person('f', 'friend')], wishes: { main: { legacies: [{ id: 'l', personId: 'f', assetId: 'flat' }, { id: 'm', personId: 'f', assetId: 'studio' }] } } };
        expect(saving('company', willed)).toBeUndefined();
    });

    it('lets both parents give, each their part', () => {
        const over = { ...flats, union: 'married' as const, partner, regime: 'community' as const };
        expect(saving('company', over)).toMatchObject({ from: ['main', 'partner'], given: [{ personId: 'a', amount: 200_000 }, { personId: 'b', amount: 200_000 }] });
    });
});

describe('life insurance in France', () => {
    it('takes money paid in before seventy out of the estate, up to a sum for each person named', () => {
        expect(saving('insuranceEarly', { main: SIXTY, people: [child('a'), child('b')], assets: worth(400_000) })).toMatchObject({
            given: [{ personId: 'a', amount: 152_500 }, { personId: 'b', amount: 152_500 }], tax: { before: 36_388, after: 0, saving: 36_388 },
        });
    });

    it('counts the contracts they already are named in', () => {
        const contracts = [{ id: 'av', kind: 'life_insurance' as const, label: '', value: 100_000, beneficiaries: [{ personId: 'a', share: 1 }] }];
        expect(saving('insuranceEarly', { main: SIXTY, people: [child('a')], assets: worth(400_000), contracts })?.given).toEqual([{ personId: 'a', amount: 52_500 }]);
    });

    it('is what a partner the law does not know can have without paying 60 %', () => {
        const over = { main: SIXTY, union: 'cohabiting' as const, partner, wishes: { main: { partner: 'everything' as const } } };
        expect(saving('insuranceEarly', { ...over, assets: worth(100_000) })).toMatchObject({ given: [{ personId: PARTNER, amount: 101_500 }], tax: { before: 59_044, after: 0 } });
        // A gift would cost them the same 60 %, and they would leave it in their turn
        expect(savings({ ...over, assets: [asset('flat', 300_000, { kind: 'home' })] }).map(({ id }) => id)).not.toContain('bare');
    });

    it('has one smaller allowance for everyone after seventy', () => {
        const over = { people: [child('a'), child('b')], assets: worth(400_000) };
        expect(savings(over).map(({ id }) => id)).not.toContain('insuranceEarly');
        expect(saving('insuranceLate', over)).toMatchObject({ given: [{ personId: 'a', amount: 15_250 }, { personId: 'b', amount: 15_250 }], tax: { saving: 6_100 } });
    });

    it('leaves the spouse the use of the money and the children the rest: it is not taxed again at the second death', () => {
        const contracts = [{ id: 'av', kind: 'life_insurance' as const, label: '', value: 400_000 }];
        const over = { main: SIXTY, union: 'married' as const, partner, regime: 'separation' as const, people: [child('a'), child('b')], contracts };
        // 62 years old: the children have 60 %, each 120,000 less 60 % of the allowance, 91,500, taxed at 20 %
        expect(saving('splitClause', over)).toMatchObject({ tax: { before: 40_088, after: 11_400, saving: 28_688 }, partner: { before: 400_000, after: 160_000 } });
        expect(saving('splitClause', { ...over, partner: { name: 'Camille' } })).toBeUndefined();
        expect(saving('splitClause', { ...over, contracts: [{ ...contracts[0], split: true }] })).toBeUndefined();
        expect(saving('splitClause', { ...over, people: [] })).toBeUndefined();
    });

    it('names the children for what they can have free of tax, and leaves the rest to the spouse', () => {
        const contracts = [{ id: 'av', kind: 'life_insurance' as const, label: '', value: 400_000 }];
        expect(saving('nameHeirs', { main: SIXTY, union: 'married', partner, regime: 'separation', people: [child('a'), child('b')], contracts })).toMatchObject({
            tax: { before: 40_088, after: 0, saving: 40_088 }, partner: { before: 400_000, after: 95_000 },
        });
    });
});

describe('the family in France', () => {
    const couple = { union: 'married' as const, partner, regime: 'separation' as const };

    it('finds what to leave the spouse for the least tax on both deaths, and never nothing', () => {
        const over = { ...couple, people: [child('a')], assets: worth(600_000), wishes: { main: { partner: 'everything' as const } } };
        const taxOf = (choice: PartnerChoice): number => totalTax(estimateEstate(spec, estateFile({ ...over, wishes: { main: { partner: choice } } }), 'main', DAY));
        // 62 years old: the use is worth 40 %. The child pays 32,194 on 270,000 now, then 9,394 on the 150,000 left to the
        // spouse outright: without an inventory, 5 % of furniture is added to it, and 1,500 for the funeral taken off
        expect(saving('spouseDeed', over)).toMatchObject({ choice: 'quarter_and_usufruct', tax: { before: 79_088, after: 41_588, saving: 37_500 } });
        expect((['usufruct', 'quarter', 'quarter_and_usufruct', 'everything'] as const).map(taxOf)).toEqual([50_194, 77_588, 41_588, 79_088]);
    });

    it('needs no deed for what the law already lets the spouse choose', () => {
        // The spouse already leaves a million, taxed up to 40 %: a quarter more would cost 15,750 then and 865 now
        const over = { ...couple, people: [child('a')], assets: [...worth(150_000), asset('hers', 1_000_000, { holder: 'partner' })], wishes: { main: { partner: 'quarter' as const } } };
        expect(saving('spouseShare', over)).toMatchObject({ choice: 'usufruct', tax: { before: 248_694, after: 232_078, saving: 16_616 } });
    });

    it('tells a civil partner that only a will leaves them something, even when no tax is saved', () => {
        const over = { union: 'civil_partnership' as const, partner, people: [child('a')] };
        expect(saving('civilWill', { ...over, assets: worth(400_000) })).toMatchObject({ choice: 'everything', tax: { before: 58_194, after: 38_088, saving: 20_106 }, partner: { before: 0, after: 200_000 } });
        expect(saving('civilWill', { ...over, assets: worth(50_000) })).toMatchObject({ tax: { before: 0, after: 0 }, partner: { before: 0, after: 25_000 } });
        expect(savings({ ...over, assets: worth(50_000), wishes: { main: { partner: 'everything' } } })).toEqual([]);
    });

    it('exempts the one who shares their life once they are married or in a civil partnership', () => {
        const over = { union: 'cohabiting' as const, partner, assets: worth(100_000) };
        expect(saving('union', { ...over, wishes: { main: { partner: 'everything' } } })).toMatchObject({ tax: { before: 59_044, after: 0, saving: 59_044 }, partner: { before: 40_956, after: 100_000 } });
        // Without a will they receive nothing today: worth saying even when it saves nothing
        expect(saving('union', { ...over, people: [child('a')] })?.partner?.before).toBe(0);
        expect(saving('union', { ...over, union: 'married', regime: 'separation' })).toBeUndefined();
    });

    it('shows what sharing everything costs the children, and how much it protects the spouse', () => {
        const over = { ...couple, people: [child('a')], assets: worth(600_000), aims: { first: 'partner' as const } };
        // By law the spouse has the use of everything, 40 % at 62. With everything shared they have it all, and the child
        // pays once on 600,000 instead of on the bare ownership only
        expect(saving('universal', over)).toMatchObject({ partner: { before: 240_000, after: 601_500 }, tax: { before: 50_194, after: 98_194, saving: -48_000 } });
        // It costs too much to be suggested to someone who wants the least tax
        expect(saving('universal', { ...over, aims: {} })).toBeUndefined();
        expect(saving('universal', { ...over, regime: 'universal' })).toBeUndefined();
        expect(saving('universal', { ...over, union: 'civil_partnership', regime: undefined })).toBeUndefined();
    });

    it('makes a step-child an heir like the others by adoption', () => {
        const over = { ...couple, people: [child('a'), child('z', { of: 'partner' })], assets: worth(400_000) };
        expect(saving('adoption', over)).toMatchObject({ about: ['z'], tax: { before: 26_194, after: 4_388, saving: 21_806 } });
        expect(saving('adoption', { ...over, people: [child('a')] })).toBeUndefined();
    });

    it('says how much an inventory of the furniture can save at most', () => {
        const over = { people: [child('a')], assets: [asset('cash', 401_500)] };
        expect(saving('inventory', over)).toMatchObject({ upTo: true, here: { amount: 20_075 }, params: { rate: 0.05 }, tax: { before: 62_209, after: 58_194, saving: 4_015 } });
        expect(saving('inventory', { ...over, assets: worth(400_000) })).toBeUndefined();
    });
});

describe('the list in France', () => {
    it('starts with what saves the most, and ends with what is only explained', () => {
        const found = savings({ people: [child('a')], assets: [asset('firm', 800_000, { kind: 'business' }), asset('cash', 200_000)] });
        const amounts = found.flatMap(({ tax }) => (tax ? [tax.saving] : []));
        expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
        expect(found.at(-1)).toMatchObject({ id: 'payLater' });
        expect(found.at(-1)).not.toHaveProperty('tax');
        expect(found.every(({ legalRef, officialUrl }) => legalRef !== '' && officialUrl.startsWith('https://'))).toBe(true);
    });

    it('is empty when there is nothing to pay, and changes nothing in the file', () => {
        expect(savings({ people: [child('a')], assets: worth(50_000) })).toEqual([]);
        const file = estateFile({ people: [child('a')], assets: worth(300_000) });
        const before = JSON.stringify(file);
        compareSavings(spec, file, 'main', DAY);
        expect(JSON.stringify(file)).toBe(before);
    });
});
