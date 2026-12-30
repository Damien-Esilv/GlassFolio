/** Ways to pay less Inheritance Tax (Epic E60 — TGLA-434): 40 % of what leaves the taxed part of an estate. */
import { describe, expect, it } from 'vitest';
import type { EstateFile, EstateSide } from '../../../../../src/services/tax/estate/estate';
import { compareSavings, lessMoney, workOut, type EstateSaving } from '../../../../../src/services/tax/estate/estateSavings';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile, person } from './estateFiles';

const spec = getJurisdiction('UK').estate;
const savings = (over: Partial<EstateFile>, side: EstateSide = 'main', day = DAY): EstateSaving[] => compareSavings(spec, estateFile({ jurisdiction: 'UK', region: 'england', ...over }), side, day);
const saving = (id: string, over: Partial<EstateFile>, side?: EstateSide): EstateSaving | undefined => savings(over, side).find(item => item.id === id);
const partner = { name: 'Simon' };
const simple = { people: [child('a')], assets: [asset('cash', 500_000)] };

describe('giving in the United Kingdom', () => {
    it('is exempt up to a sum a year, and what the year before left of it', () => {
        const found = saving('annual', simple);
        expect(found).toMatchObject({ given: [{ personId: 'a', amount: 6_000 }], tax: { before: 70_000, after: 67_600, saving: 2_400 } });
        expect(found).not.toHaveProperty('after');
        expect(saving('annual', { ...simple, gifts: [{ id: 'g', personId: 'a', date: '2026-05-01', amount: 2_000 }] })?.given).toEqual([{ personId: 'a', amount: 4_000 }]);
        expect(saving('annual', { ...simple, gifts: [{ id: 'g', personId: 'a', date: '2026-05-01', amount: 9_000 }] })).toBeUndefined();
    });

    it('counts for nothing seven years later: what is taxed today, as far as there is money for it', () => {
        expect(saving('sevenYears', simple)).toMatchObject({ given: [{ personId: 'a', amount: 175_000 }], after: { count: 7, unit: 'years' }, tax: { before: 70_000, after: 0, saving: 70_000 } });
        expect(saving('sevenYears', { people: [child('a')], assets: [asset('house', 600_000, { kind: 'property' }), asset('cash', 50_000)] })).toMatchObject({ given: [{ personId: 'a', amount: 50_000 }], tax: { saving: 20_000 } });
    });

    it('takes out what will be taxed by then: unused pensions count from April 2027, as the law already says', () => {
        // 500,000 of money and 200,000 of pension: 375,000 above the threshold in seven years, 175,000 today
        const found = saving('sevenYears', { ...simple, contracts: [{ id: 'sipp', kind: 'pension', label: '', value: 200_000 }] });
        expect(found).toMatchObject({ given: [{ personId: 'a', amount: 375_000 }], tax: { before: 150_000, after: 0, saving: 150_000 } });
    });

    it('lets both of a couple give', () => {
        const over = { union: 'married' as const, partner, people: [child('a')], assets: [asset('his', 600_000), asset('hers', 400_000, { holder: 'partner' as const })] };
        expect(saving('annual', over)?.given).toEqual([{ personId: 'a', amount: 12_000 }]);
        expect(saving('sevenYears', over)).toMatchObject({ given: [{ personId: 'a', amount: 350_000 }], tax: { before: 140_000, after: 0 } });
    });
});

describe('a will in the United Kingdom', () => {
    it('lowers the rate when a tenth goes to a charity, for a little less left to the others', () => {
        expect(saving('charity', simple)).toMatchObject({ params: { rate: 0.36 }, here: { amount: 17_500, less: 4_200 }, tax: { before: 70_000, after: 56_700, saving: 13_300 } });
        // The tenth is worked out before the band of the home
        const home = { people: [child('a')], assets: [asset('home', 600_000, { kind: 'home' })] };
        expect(saving('charity', home)).toMatchObject({ here: { amount: 27_500 }, tax: { before: 40_000, after: 26_100 } });
    });

    it('leaves more to the others when a legacy only has to be completed', () => {
        // 10 % of the 175,000 above the threshold is 17,500: 15,000 of it is left already, taxed at 40 % on the rest
        const over = { people: [child('a'), person('rspca', 'charity')], assets: [asset('cash', 500_000)], wishes: { main: { legacies: [{ id: 'l', personId: 'rspca', amount: 15_000 }] } } };
        expect(saving('charity', over)).toMatchObject({ say: 'complete', here: { amount: 2_500, more: 4_800 }, tax: { before: 64_000, after: 56_700, saving: 7_300 } });
    });

    it('is the will of the survivor when only the second death pays', () => {
        const over = { union: 'married' as const, partner, people: [child('a')], assets: [asset('cash', 900_000)], wishes: { main: { partner: 'everything' as const } } };
        expect(saving('charity', over)).toMatchObject({ here: { amount: 25_000 }, tax: { before: 100_000, after: 81_000 } });
    });

    it('leaves the home to a child rather than to a friend, for its own band', () => {
        const over = { people: [child('a'), person('f', 'friend')], assets: [asset('home', 400_000, { kind: 'home' }), asset('cash', 300_000)], wishes: { main: { legacies: [{ id: 'l', personId: 'f', assetId: 'home' }] } } };
        expect(saving('home', over)).toMatchObject({ tax: { before: 150_000, after: 80_000, saving: 70_000 } });
        expect(saving('home', { ...over, wishes: {} })).toBeUndefined();
    });

    it('exempts a partner once married, who then has both thresholds', () => {
        const over = { union: 'cohabiting' as const, partner, people: [child('a')], assets: [asset('cash', 700_000)], wishes: { main: { partner: 'everything' as const } } };
        expect(saving('ukUnion', over)).toMatchObject({ tax: { before: 240_000, after: 20_000, saving: 220_000 }, partner: { before: 550_000, after: 700_000 } });
    });
});

describe('gains in the United Kingdom', () => {
    const shares = { people: [child('a')], assets: [asset('shares', 500_000, { kind: 'investments', gain: 400_000 })] };

    it('are taxed when something is given, as if it were sold', () => {
        // 6,000 given hold 4,800 of gain: 1,800 above the exemption of the year, at 24 %. That tax leaves the estate too
        expect(saving('annual', shares)).toMatchObject({ given: [{ personId: 'a', amount: 6_000 }], cost: 432, tax: { before: 70_000, after: 67_859.2 } });
        // The gift and its tax, 1.192 for each pound less 720, take away the 175,000 above the threshold
        expect(saving('sevenYears', shares)).toMatchObject({ given: [{ personId: 'a', amount: 147_417 }], cost: 27_584.06, tax: { before: 70_000, after: 27_584.06, saving: 42_415.94 } });
    });

    it('leave less to give: that tax is paid with what is left, never with what they want to keep', () => {
        // Three quarters are a gain: 1.18 for each pound given, less 720 for the exemption, make 300,000
        const over = { people: [child('a')], assets: [asset('home', 700_000, { kind: 'home' }), asset('shares', 400_000, { kind: 'investments', gain: 300_000 })], aims: { keep: 100_000 } };
        expect(saving('sevenYears', over)).toMatchObject({ given: [{ personId: 'a', amount: 254_847 }], cost: 45_152.46, tax: { before: 240_000, after: 165_152.68 } });
        expect(saving('annual', { ...over, aims: { keep: 394_000 } })).toMatchObject({ given: [{ personId: 'a', amount: 5_694 }], cost: 304.92 });
    });

    it('come last: money is given first, then what an ISA holds, then what gained the least', () => {
        const over = { people: [child('a')], assets: [asset('shares', 300_000, { kind: 'investments', gain: 240_000 }), asset('isa', 200_000, { kind: 'tax_free' })] };
        expect(saving('sevenYears', over)).toMatchObject({ given: [{ personId: 'a', amount: 175_000 }], tax: { before: 70_000, after: 0 } });
        expect(saving('sevenYears', over)).not.toHaveProperty('cost');
        // 25,000 on top of the money, from the ISA; or from coins, a fifth of which is a gain: 24,542 and their tax
        expect(saving('sevenYears', { ...over, assets: [over.assets[0], asset('cash', 150_000), asset('isa', 50_000, { kind: 'tax_free' })] })).not.toHaveProperty('cost');
        expect(saving('sevenYears', { ...over, assets: [over.assets[0], asset('cash', 150_000), asset('coins', 50_000, { kind: 'crypto', gain: 10_000 })] })).toMatchObject({ given: [{ personId: 'a', amount: 174_542 }], cost: 458.02 });
    });

    it('pays a debt with what gained the most, and gives the rest', () => {
        const [old, recent] = [asset('old', 50_000, { kind: 'investments', gain: 25_000 }), asset('recent', 50_000, { kind: 'investments' })];
        const over = { people: [child('a')], assets: [asset('house', 600_000, { kind: 'property' }), old, recent], debts: [{ id: 'car', label: '', amount: 50_000 }] };
        expect(saving('sevenYears', over)).toMatchObject({ given: [{ personId: 'a', amount: 50_000 }], tax: { saving: 20_000 } });
        expect(saving('sevenYears', over)).not.toHaveProperty('cost');
    });

    it('counts the gain of what is left, once the first ones are given', () => {
        const [old, recent] = [asset('old', 50_000, { kind: 'investments', gain: 25_000 }), asset('recent', 50_000, { kind: 'investments' })];
        const file = estateFile({ jurisdiction: 'UK', region: 'england', people: [child('a')], assets: [asset('house', 600_000, { kind: 'property' }), old, recent] });
        const next = compareSavings(spec, lessMoney(file, { side: 'main' }, 50_000), 'main', DAY).find(({ id }) => id === 'sevenYears');
        // Half is a gain: 1.12 for each pound given, less 720, make the 50,000 left
        expect(next).toMatchObject({ given: [{ personId: 'a', amount: 45_285 }], cost: 4_714.2 });
    });

    it('are wiped out by a death: what gained the most is better kept until then, even without any Inheritance Tax', () => {
        expect(saving('keepGains', shares)).toMatchObject({ here: { gain: 400_000 }, avoids: 95_280 });
        expect(saving('keepGains', shares)).not.toHaveProperty('tax');
        const coins = (gain: number, over: object = {}): EstateFile['assets'][number] => asset(`coins-${gain}`, 50_000, { kind: 'crypto', gain, ...over });
        expect(saving('keepGains', { people: [child('a')], assets: [coins(23_000)] })).toMatchObject({ here: { gain: 23_000 }, avoids: 4_800 });
        expect(saving('keepGains', { people: [child('a')], assets: [coins(3_000)] })).toBeUndefined();
        // Each of a couple has an exemption
        expect(saving('keepGains', { union: 'married', partner, people: [child('a')], assets: [coins(23_000), coins(13_000, { holder: 'partner' })] })).toMatchObject({ here: { gain: 36_000 }, avoids: 7_200 });
    });
});

describe('a property to let in the United Kingdom', () => {
    const flat = asset('flat', 300_000, { kind: 'property', gain: 103_000 });
    const over = { people: [child('a'), child('b')], assets: [asset('cash', 500_000), flat] };

    it('can be given for good: a sale for the tax on gains, paid now, and nothing of it is left seven years later', () => {
        // 24 % of the 100,000 above the exemption of the year: that money leaves the estate too
        expect(saving('letGift', over)).toMatchObject({
            about: ['flat'], here: { gain: 103_000 }, from: ['main'], given: [{ personId: 'a', amount: 150_000 }, { personId: 'b', amount: 150_000 }],
            after: { count: 7, unit: 'years' }, cost: 24_000, tax: { before: 190_000, after: 84_400, saving: 105_600 },
        });
        expect(saving('letGift', { ...over, assets: [over.assets[0], { ...flat, kind: 'home' }] })).toBeUndefined();
    });

    it('goes with its loan: what is given is what is left once it is repaid', () => {
        const owing = (amount: number): Partial<EstateFile> => ({ ...over, debts: [{ id: 'loan', label: '', amount, assetId: 'flat' }, { id: 'car', label: '', amount: 10_000 }] });
        const found = workOut(spec, estateFile({ jurisdiction: 'UK', region: 'england', ...owing(100_000) }), 'main', DAY).find(({ id }) => id === 'letGift');
        expect(found).toMatchObject({ given: [{ personId: 'a', amount: 100_000 }, { personId: 'b', amount: 100_000 }], cost: 24_000, tax: { before: 146_000, after: 80_400 } });
        expect(found?.file?.debts.map(({ id }) => id)).toEqual(['car']);
        expect(saving('letGift', owing(300_000))).toBeUndefined();
    });

    it('costs its tax even without the money to pay it at once: the estate is not worth less for that', () => {
        // The band of the home and the threshold: 500,000. Without the flat, 110,000 of the rest is taxed
        const poor = { people: [child('a')], assets: [asset('home', 600_000, { kind: 'home' }), asset('cash', 10_000), flat] };
        expect(saving('letGift', poor)).toMatchObject({ cost: 24_000, tax: { before: 164_000, after: 68_000 } });
        // What they want to keep is not for that tax either
        expect(saving('letGift', { ...over, aims: { keep: 490_000 } })).toMatchObject({ cost: 24_000, tax: { before: 190_000, after: 94_000 } });
    });

    it('is given by both when it belongs to both, each with an exemption for their half of the gain', () => {
        const both = { union: 'married' as const, partner, people: [child('a')], assets: [asset('cash', 900_000), { ...flat, holder: 'both' as const }] };
        expect(saving('letGift', both)).toMatchObject({ from: ['main', 'partner'], given: [{ personId: 'a', amount: 300_000 }], cost: 23_280 });
    });

    it('is for the heir the will leaves it to, and stays when it is for someone else', () => {
        const willed = (personId: string): Partial<EstateFile> => ({ ...over, people: [...over.people, person('f', 'friend')], wishes: { main: { legacies: [{ id: 'l', personId, assetId: 'flat' }] } } });
        expect(saving('letGift', willed('b'))?.given).toEqual([{ personId: 'b', amount: 300_000 }]);
        expect(saving('letGift', willed('f'))).toBeUndefined();
    });

    it('waits for the heirs to be of age, and is not for a partner', () => {
        expect(saving('letGift', { ...over, people: [child('a'), child('b', { birthDate: '2012-01-01' })] })).toBeUndefined();
        expect(saving('letGift', { ...over, people: [child('a'), child('b', { birthDate: '2000-01-01' })] })).toBeDefined();
        expect(saving('letGift', { ...over, union: 'cohabiting', partner, people: [], wishes: { main: { partner: 'everything' } } })).toBeUndefined();
    });

    it('says when nobody knows its gain: that tax is not counted', () => {
        const of = (gain?: number): EstateSaving | undefined => saving('letGift', { ...over, assets: [over.assets[0], asset('flat', 300_000, { kind: 'property', gain })] });
        expect(of()).toMatchObject({ say: 'unknown', here: {}, tax: { before: 190_000, after: 70_000 } });
        expect(of()).not.toHaveProperty('cost');
        // Nothing to say of a gain that is not taxed
        expect(of(0)).not.toHaveProperty('here');
        expect(of(3_000)).not.toHaveProperty('here');
    });

    it('is better kept until the death when nothing else is due: its gain is wiped out', () => {
        expect(saving('keepGains', { people: [child('a')], assets: [flat] })).toMatchObject({ here: { gain: 103_000 }, avoids: 24_000 });
        const shares = asset('shares', 50_000, { kind: 'investments', gain: 20_000 });
        expect(saving('keepGains', { people: [child('a')], assets: [flat, shares] })).toMatchObject({ here: { gain: 123_000 }, avoids: 28_800 });
    });
});

describe('an ISA in the United Kingdom', () => {
    it('leaves the spouse as much to save free of tax', () => {
        const over = { union: 'married' as const, partner, people: [child('a')], assets: [asset('his', 80_000, { kind: 'tax_free' }), asset('hers', 30_000, { kind: 'tax_free', holder: 'partner' })] };
        expect(saving('isaSpouse', over)).toMatchObject({ params: { years: 3 }, here: { amount: 80_000 } });
        expect(saving('isaSpouse', over, 'partner')).toMatchObject({ here: { amount: 30_000 } });
        expect(saving('isaSpouse', { ...over, union: 'cohabiting' })).toBeUndefined();
    });

    it('can be filled every year for each child or grandchild under age', () => {
        const people = [child('a', { birthDate: '1990-01-01' }), child('b', { birthDate: '2012-01-01' }), person('tom', 'grandchild', { parentId: 'a', birthDate: '2018-03-02' })];
        expect(saving('juniorIsa', { ...simple, people })).toMatchObject({ params: { limit: 9_000 }, here: { amount: 18_000 } });
        expect(saving('juniorIsa', { ...simple, people: people.slice(0, 1) })).toBeUndefined();
        expect(saving('juniorIsa', { people, assets: [asset('cash', 100_000)] })).toBeUndefined();
    });
});

describe('a home and a business in the United Kingdom', () => {
    it('say how much the relief of a business avoids, as long as it is not sold', () => {
        const over = { people: [child('a')], assets: [asset('firm', 1_000_000, { kind: 'business' }), asset('cash', 400_000)] };
        expect(saving('ukBusiness', over)).toMatchObject({ params: { cap: 2_500_000, aboveRate: 0.5, years: 2, landYears: 7 }, here: { saved: 400_000 } });
        expect(saving('ukBusiness', { ...over, assets: [asset('fields', 200_000, { kind: 'farmland' }), asset('cash', 400_000)] })).toMatchObject({ here: { saved: 80_000 } });
        expect(saving('ukBusiness', simple)).toBeUndefined();
    });

    it('can still bring the band of a home that was sold, for those who left one', () => {
        expect(saving('downsizing', simple)).toMatchObject({ params: { band: 175_000, date: '2015-07-08' }, here: { most: 70_000 }, afterDeath: true });
        expect(saving('downsizing', { ...simple, assets: [asset('home', 90_000, { kind: 'home' }), asset('cash', 500_000)] })).toBeUndefined();
        expect(saving('downsizing', { ...simple, people: [person('f', 'friend')] })).toBeUndefined();
        const couple = { union: 'married' as const, partner, people: [child('a')], assets: [asset('cash', 1_000_000)], wishes: { main: { partner: 'everything' as const } } };
        expect(saving('downsizing', couple)).toMatchObject({ here: { most: 140_000 } });
    });

    it('are taxed on what they are sold for soon after a death, like shares: a tenth less gives tax back', () => {
        expect(saving('lossRelief', { people: [child('a')], assets: [asset('shares', 600_000, { kind: 'investments' })] })).toMatchObject({ params: { months: 12, years: 3 }, here: { saved: 24_000 }, afterDeath: true });
        expect(saving('lossRelief', { people: [child('a')], assets: [asset('isa', 600_000, { kind: 'tax_free' })] })).toMatchObject({ here: { saved: 24_000 } });
        // Never for coins
        expect(saving('lossRelief', { people: [child('a')], assets: [asset('coins', 600_000, { kind: 'crypto' })] })).toBeUndefined();
    });
});

describe('what is only explained in the United Kingdom', () => {
    it('says how much would be lost with the keys of the coins', () => {
        expect(saving('coinKeys', { people: [child('a')], assets: [asset('coins', 50_000, { kind: 'crypto' })] })).toMatchObject({ here: { amount: 50_000 } });
        expect(saving('coinKeys', simple)).toBeUndefined();
    });

    it('says what pensions will add from April 2027, even when nothing is due today', () => {
        const pension = { id: 'sipp', kind: 'pension' as const, label: '', value: 200_000 };
        const found = saving('pensions', { ...simple, assets: [asset('cash', 300_000)], contracts: [pension] });
        expect(found).toMatchObject({ params: { date: '2027-04-06' }, here: { more: 70_000 } });
        expect(found).not.toHaveProperty('tax');
        expect(savings({ ...simple, contracts: [pension] }, 'main', '2028-01-01').map(({ id }) => id)).not.toContain('pensions');
    });

    it('mentions gifts out of income when there is tax to pay', () => {
        expect(savings(simple).at(-1)).toMatchObject({ id: 'incomeGifts' });
        expect(savings({ ...simple, assets: [asset('cash', 100_000)] })).toEqual([]);
    });
});
