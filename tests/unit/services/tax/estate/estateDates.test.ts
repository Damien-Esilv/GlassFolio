/**
 * What time changes for an estate (Epic E60 — TGLA-442): a gift that can be made again, a birthday that opens or ends
 * something, the end of a tax year. Each date is worked out like the ways to pay less: the day before, then that day.
 */
import { describe, expect, it } from 'vitest';
import type { EstateFile, EstateSide } from '../../../../../src/services/tax/estate/estate';
import { estateDates, type WorkedDate } from '../../../../../src/services/tax/estate/estateDates';
import { datesAhead } from '../../../../../src/services/tax/estate/estateReminders';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile, person, worth } from './estateFiles';

const FAR = '2041-06-15';
const datesIn = (jurisdiction: 'FR' | 'UK') => (over: Partial<EstateFile>, side: EstateSide = 'main', until = FAR): WorkedDate[] =>
    estateDates(getJurisdiction(jurisdiction).estate, estateFile({ jurisdiction, ...(jurisdiction === 'UK' ? { region: 'england' } : {}), ...over }), side, DAY, until);
const only = (dates: WorkedDate[], key: string): WorkedDate[] => dates.filter(date => date.key === key);
const gift = (over: Partial<EstateFile['gifts'][number]>): EstateFile['gifts'][number] => ({ id: 'g', personId: 'a', date: '2012-03-10', amount: 100_000, ...over });
const born = (birthDate: string): Pick<EstateFile, 'main'> => ({ main: { birthDate } });
const partner = { name: 'Camille', birthDate: '1964-02-01' };

describe('a gift in France', () => {
    const dates = datesIn('FR');
    const family = { people: [child('a')], assets: worth(300_000) };

    it('can be made again after fifteen years: how much, what it saves, and what waiting is worth by itself', () => {
        expect(only(dates({ ...family, gifts: [gift({})] }), 'frGiftRenewed')).toEqual([{
            key: 'frGiftRenewed', id: 'frGiftRenewed:main:a:2027-03-10', day: '2027-03-10', people: ['a'], from: ['main'], params: { date: '2012-03-10', years: 15 },
            amount: 100_000, saving: 20_000, after: { count: 15, unit: 'years' }, tax: { before: 58_194, after: 38_194 }, officialUrl: expect.stringMatching(/^https:/),
        }]);
    });

    it('brings back what it had used of the allowance, no more', () => {
        const gifts = [gift({ amount: 60_000 }), gift({ id: 'h', date: '2015-01-01', amount: 80_000 })];
        // The second one had 40,000 of allowance left, and was taxed on the rest
        expect(only(dates({ ...family, gifts }), 'frGiftRenewed').map(({ day, amount }) => ({ day, amount }))).toEqual([{ day: '2027-03-10', amount: 60_000 }, { day: '2030-01-01', amount: 40_000 }]);
    });

    it('stops counting when it was taxed: the low steps of the scale are free again', () => {
        const gifts = [gift({}), gift({ id: 'h', date: '2015-01-01', amount: 80_000 })];
        const found = dates({ ...family, gifts });
        expect(only(found, 'frGiftRenewed').map(({ day }) => day)).toEqual(['2027-03-10']);
        // 200,000 on top of 80,000, all at 20 %, then alone
        expect(only(found, 'giftForgotten')).toMatchObject([{ day: '2030-01-01', people: ['a'], params: { date: '2015-01-01', years: 15 }, amount: 80_000, tax: { before: 40_000, after: 38_194 } }]);
    });

    it('is one date when both parents gave the same day, or when it was made in two parts', () => {
        const both = { ...family, union: 'married' as const, regime: 'separation' as const, partner, gifts: [gift({}), gift({ id: 'h', from: 'partner' })] };
        expect(only(dates(both), 'frGiftRenewed')).toMatchObject([{ from: ['main', 'partner'], amount: 200_000 }]);
        expect(only(dates({ ...family, gifts: [gift({ amount: 30_000 }), gift({ id: 'h', amount: 20_000 })] }), 'frGiftRenewed')).toMatchObject([{ amount: 50_000 }]);
    });

    it('is one date for two children who received the same day, and counts once', () => {
        const twins = { people: [child('a'), child('b')], assets: worth(600_000), gifts: [gift({}), gift({ id: 'h', personId: 'b' })] };
        expect(only(dates(twins), 'frGiftRenewed')).toMatchObject([{ id: 'frGiftRenewed:main:a+b:2027-03-10', people: ['a', 'b'], amount: 200_000, saving: 40_000, tax: { before: 116_388, after: 76_388 } }]);
    });

    it('is over once it was made again', () => {
        const again = (amount: number) => dates({ ...family, gifts: [gift({ date: '2011-07-01' }), gift({ id: 'h', date: '2026-06-01', amount })] });
        // Taxed when it was made: the allowance was still used
        expect(only(again(30_000), 'frGiftRenewed')).toMatchObject([{ day: '2026-07-01', amount: 100_000 }]);
        const since = (amount: number): WorkedDate[] => estateDates(getJurisdiction('FR').estate, estateFile({ ...family, gifts: [gift({ date: '2011-06-01' }), gift({ id: 'h', date: '2026-06-10', amount })] }), 'main', '2026-05-31', '2026-06-15');
        expect(only(since(30_000), 'frGiftRenewed')).toMatchObject([{ day: '2026-06-01', amount: 70_000 }]);
        expect(only(since(100_000), 'frGiftRenewed')).toEqual([]);
    });

    it('is said even without money to give, and never for someone the law gives no allowance', () => {
        expect(only(dates({ people: [child('a')], gifts: [gift({})] }), 'frGiftRenewed')).toMatchObject([{ amount: 100_000 }]);
        expect(only(dates({ people: [child('a')], gifts: [gift({})] }), 'frGiftRenewed')[0]).not.toHaveProperty('saving');
        expect(dates({ people: [person('a', 'friend')], gifts: [gift({})] })).toEqual([]);
        expect(dates({ people: [child('a', { deceased: true })], gifts: [gift({})] })).toEqual([]);
    });

    it('has a date of its own for the family gift of money, while its giver is young enough', () => {
        const cash = { ...family, ...born('1960-05-12'), gifts: [gift({ date: '2013-03-10', amount: 31_865, familyCash: true })] };
        expect(only(dates(cash), 'frFamilyCashRenewed')).toMatchObject([{ day: '2028-03-10', amount: 31_865, saving: 6_373 }]);
        expect(only(dates(cash), 'frGiftRenewed')).toEqual([]);
        expect(only(dates({ ...cash, ...born('1946-05-12') }), 'frFamilyCashRenewed')).toEqual([]);
    });
});

describe('a birthday in France', () => {
    const dates = datesIn('FR');
    const family = { people: [child('a')], assets: worth(300_000) };

    it('ends the better rule of life insurance at 70, and opens the other one', () => {
        const found = dates({ ...family, ...born('1957-03-10') });
        expect(only(found, 'frInsuranceAge')).toMatchObject([{ id: 'frInsuranceAge:main::2027-03-10', day: '2027-03-10', by: '2027-03-09', from: ['main'], params: { age: 70 }, amount: 152_500, saving: 30_500 }]);
        expect(only(found, 'frInsuranceLate')).toMatchObject([{ day: '2027-03-10', params: { age: 70 }, amount: 30_500, saving: 6_100 }]);
        expect(only(found, 'frInsuranceLate')[0]).not.toHaveProperty('by');
    });

    it('ends the family gift of money at 80', () => {
        expect(only(dates({ ...family, ...born('1949-03-10') }), 'frFamilyCashAge')).toMatchObject([{ by: '2029-03-09', amount: 31_865, saving: 6_373 }]);
    });

    it('opens it when the one who receives is of age', () => {
        const kid = { ...family, people: [child('a', { birthDate: '2010-09-01' })] };
        expect(only(dates(kid), 'frGiftAdult')).toMatchObject([{ day: '2028-09-01', people: ['a'], params: { age: 18 }, amount: 31_865, saving: 6_373 }]);
        // The same money between one more child saves nothing more: what the law lets them receive is still worth knowing
        const [third] = only(dates({ people: [child('b'), child('c'), child('a', { birthDate: '2010-09-01' })], assets: [asset('house', 900_000, { kind: 'property' }), asset('cash', 50_000)] }), 'frGiftAdult');
        expect(third).toMatchObject({ people: ['a'], amount: 31_865 });
        expect(third).not.toHaveProperty('saving');
        // Too late for a giver who is over 80 by then
        expect(only(dates({ ...kid, ...born('1946-05-12') }), 'frGiftAdult')).toEqual([]);
        // Nieces and nephews only without children
        const niece = person('n', 'niece_nephew', { parentId: 's', birthDate: '2010-09-01' });
        expect(only(dates({ ...family, people: [child('a'), person('s', 'sibling'), niece] }), 'frGiftAdult')).toEqual([]);
        expect(only(dates({ ...family, people: [person('s', 'sibling'), niece] }), 'frGiftAdult')).toHaveLength(1);
    });

    it('makes a gift that keeps the use cost more, every ten years', () => {
        const home = { people: [child('a')], assets: [asset('flat', 300_000, { kind: 'home' }), asset('furniture', 0, { kind: 'movables' })] };
        // 80,000 above the allowance at 70, then 110,000
        expect(only(dates(home), 'frUsufructAge').slice(0, 1)).toMatchObject([{ day: '2027-05-12', by: '2027-05-11', about: ['flat'], params: { age: 71, rate: 0.6, nextRate: 0.7 }, saving: 6_000 }]);
        expect(only(dates(home), 'frUsufructAge').map(({ day }) => day)).toEqual(['2027-05-12', '2037-05-12']);
        // Nothing to give that way
        expect(only(dates(family), 'frUsufructAge')).toEqual([]);
    });

    it('is worth as much for the survivor, whose birthday also changes what doing nothing costs', () => {
        const couple = {
            union: 'married' as const, regime: 'community' as const, main: { birthDate: '1960-02-03' }, partner: { name: 'Camille', birthDate: '1962-05-06' }, people: [child('a')],
            assets: [asset('shares', 900_000, { kind: 'investments' }), asset('furniture', 0, { kind: 'movables' })],
        };
        // 10 % more of 450,000, at 20 %; the use the survivor receives counts for less from the same day
        expect(only(dates(couple), 'frUsufructAge').map(({ day, from, saving }) => ({ day, from, saving }))).toEqual([
            { day: '2031-02-03', from: ['main'], saving: 9_000 }, { day: '2033-05-06', from: ['partner'], saving: 9_000 }, { day: '2041-02-03', from: ['main'], saving: 9_000 },
        ]);
    });

    it('ends the halved duties on a business at 70: the gift stays possible, and costs twice as much', () => {
        const business = { people: [child('a')], assets: [asset('shop', 2_000_000, { kind: 'business' }), asset('furniture', 0, { kind: 'movables' })], ...born('1957-03-10') };
        // 400,000 taxed above the allowance: 78,194 of duties, or half of it
        expect(only(dates(business), 'frBusinessGiftAge')).toMatchObject([{ by: '2027-03-09', params: { age: 70 }, amount: 2_000_000, about: ['shop'], saving: 39_097 }]);
        expect(only(dates({ ...family, ...born('1957-03-10') }), 'frBusinessGiftAge')).toEqual([]);
    });

    it('changes the rule of a pension saved with an insurer at 70, whenever it was paid in', () => {
        const retired = { ...family, contracts: [{ id: 'p', kind: 'pension' as const, label: 'PER', value: 150_000 }], ...born('1957-03-10') };
        // Free up to 152,500, then on top of the estate above 30,500
        expect(only(dates(retired), 'frPensionAge')).toMatchObject([{ day: '2027-03-10', by: '2027-03-09', params: { age: 70 }, tax: { before: 38_194, after: 62_094 } }]);
        expect(only(dates({ ...family, ...born('1957-03-10') }), 'frPensionAge')).toEqual([]);
    });

    it('is only worth saying when it changes the tax', () => {
        expect(dates({ people: [child('a')], assets: worth(80_000), ...born('1957-03-10') })).toEqual([]);
        expect(dates({ people: [child('a')], assets: worth(80_000), main: {} })).toEqual([]);
    });

    it('counts for each of a couple', () => {
        const couple = { union: 'married' as const, regime: 'separation' as const, partner: { name: 'Camille', birthDate: '1957-03-10' }, people: [child('a')], assets: [asset('his', 300_000), asset('hers', 300_000, { holder: 'partner' as const })] };
        expect(only(dates(couple), 'frInsuranceAge')).toMatchObject([{ from: ['partner'], day: '2027-03-10', amount: 152_500 }]);
    });
});

describe('in the United Kingdom', () => {
    const dates = datesIn('UK');

    it('says what ends on the eve before what begins that day', () => {
        const found = dates({ people: [child('a')], assets: [asset('cash', 600_000)], contracts: [{ id: 'sipp', kind: 'pension', label: '', value: 100_000 }] });
        expect(found.slice(0, 2).map(({ key, day }) => [key, day])).toEqual([['ukYearEnd', '2027-04-06'], ['ukPensionsCount', '2027-04-06']]);
    });
    const family = { people: [child('a')], assets: [asset('cash', 500_000)] };

    it('forgets a gift after seven years: the threshold it used is free again', () => {
        // 50,000 less two yearly exemptions
        expect(only(dates({ ...family, gifts: [gift({ date: '2020-01-10', amount: 50_000 })] }), 'giftForgotten')).toMatchObject([{
            day: '2027-01-10', people: ['a'], params: { date: '2020-01-10', years: 7 }, amount: 44_000, tax: { before: 87_600, after: 70_000 },
        }]);
        expect(only(dates({ ...family, gifts: [gift({ date: '2020-01-10', amount: 5_000 })] }), 'giftForgotten')).toEqual([]);
        // It counts until then even when the one who received it has died since
        const people = [child('a', { deceased: true }), child('b')];
        expect(only(dates({ ...family, people, gifts: [gift({ date: '2020-01-10', amount: 50_000 })] }), 'giftForgotten')).toMatchObject([{ people: ['a'], amount: 44_000, tax: { before: 87_600, after: 70_000 } }]);
    });

    it('taxes a gift above the threshold a little less every year from the third', () => {
        const found = only(dates({ ...family, gifts: [gift({ date: '2024-01-10', amount: 400_000 })] }), 'ukGiftTaper');
        expect(found.map(({ day, tax }) => ({ day, tax }))).toEqual([
            { day: '2027-01-10', tax: { before: 227_600, after: 222_080 } }, { day: '2028-01-10', tax: { before: 222_080, after: 216_560 } },
            { day: '2029-01-10', tax: { before: 216_560, after: 211_040 } }, { day: '2030-01-10', tax: { before: 211_040, after: 205_520 } },
        ]);
        expect(found[0]).toMatchObject({ params: { date: '2024-01-10', years: 3 } });
        // Within the threshold, nothing is paid on it
        expect(only(dates({ ...family, gifts: [gift({ date: '2024-01-10', amount: 50_000 })] }), 'ukGiftTaper')).toEqual([]);
    });

    it('loses what the year before left of the yearly exemption', () => {
        // 6,000 can be given before that day and as much after it: only 3,000 is gone
        expect(only(dates(family), 'ukYearEnd')).toMatchObject([{ day: '2027-04-06', by: '2027-04-05', params: { yearly: 3_000 }, amount: 3_000, saving: 1_200 }]);
        // This year's comes first
        expect(only(dates({ ...family, gifts: [gift({ date: '2026-05-01', amount: 4_000 })] }), 'ukYearEnd')).toMatchObject([{ amount: 2_000, saving: 800 }]);
        // Used last year: what is left of this one is kept
        expect(only(dates({ ...family, gifts: [gift({ date: '2026-01-10', amount: 6_000 })] }), 'ukYearEnd')).toEqual([]);
        expect(only(dates({ people: [child('a')], assets: [asset('cash', 100_000)] }), 'ukYearEnd')).toEqual([]);
    });

    it('counts unused pensions from April 2027, and taxes who inherits them from 75', () => {
        const retired = { ...family, contracts: [{ id: 'p', kind: 'pension' as const, label: 'SIPP', value: 100_000 }] };
        expect(only(dates(retired), 'ukPensionsCount')).toMatchObject([{ day: '2027-04-06', by: '2027-04-05', tax: { before: 70_000, after: 110_000 } }]);
        expect(only(dates(retired), 'ukPensionAge')).toMatchObject([{ day: '2031-05-12', by: '2031-05-11', params: { age: 75 }, amount: 100_000 }]);
        expect(only(dates(family), 'ukPensionsCount')).toEqual([]);
        expect(only(dates(family), 'ukPensionAge')).toEqual([]);
    });
});

describe('the list', () => {
    it('starts with the soonest, and stops at a day', () => {
        const over = { people: [child('a')], assets: worth(300_000), ...born('1957-03-10'), gifts: [gift({ date: '2014-01-01', amount: 20_000 }), gift({ id: 'old', date: '2005-01-01' })] };
        const days = datesIn('FR')(over).map(({ day }) => day);
        expect(days).toEqual([...days].sort());
        // The gifts of 2027 open before the birthday of March
        expect(days[0]).toBe('2027-01-01');
        expect(days).not.toContain('2020-01-01');
        expect(datesIn('FR')(over, 'main', '2028-12-31').map(({ day }) => day)).toEqual(days.filter(day => day <= '2028-12-31'));
    });
});

describe('what the page of an estate says of the years to come', () => {
    const ahead = (over: Partial<EstateFile> = {}) => datesAhead(
        { id: 'r1', file: estateFile({ main: { name: 'Monique' }, people: [child('a', { name: '' })], assets: worth(300_000), gifts: [gift({ date: '2026-01-10' })], ...over }) }, 'main', DAY, id => `<${id}>`,
    );

    it('goes fifteen years ahead, or to the day of the death that is worked out', () => {
        expect(ahead().at(-1)).toMatchObject({ key: 'frGiftRenewed', since: '2041-01-10', tax: { before: 58_194, after: 38_194 } });
        expect(ahead({ day: '2035-01-01' }).map(({ key }) => key)).toEqual(['frFamilyCashRaised', 'frReducedGift', 'frFamilyCashRaisedEnds', 'frReducedGiftEnds']);
        expect(ahead({ day: '2026-06-01' })).toEqual([]);
    });

    it('names who receives, and who of a couple it is about', () => {
        expect(ahead().at(-1)?.params).toEqual({ date: '2026-01-10', years: 15, amount: 100_000, name: '<a>' });
        expect(ahead({ union: 'married', regime: 'separation', partner }).at(-1)?.params).toMatchObject({ name: '<a>', who: 'Monique' });
    });
});
