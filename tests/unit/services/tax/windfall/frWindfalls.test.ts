/** Money received once, in France (Epic E59 — TGLA-390). The duties are the worked examples of service-public.gouv.fr (F14203, F35794). */
import { describe, expect, it } from 'vitest';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import type { Windfall, WindfallAdvice } from '../../../../../src/services/tax/windfall/windfall';

const spec = getJurisdiction('FR').windfalls;
let next = 0;
const windfall = (over: Partial<Windfall>): Windfall => ({ id: `w${next++}`, jurisdiction: 'FR', taxYear: '2025', kind: 'cash_gift', date: '2025-05-12', amount: 1_000, updatedAt: '', ...over });
const advise = (over: Partial<Windfall>, others: Windfall[] = []): WindfallAdvice => spec.advise(windfall(over), others, {});
const figure = (advice: WindfallAdvice, key: string): number | undefined => advice.figures.find(item => item.key === key)?.amount;
const notes = (advice: WindfallAdvice): string[] => advice.notes.map(({ key }) => key);

describe('a gift', () => {
    // Givers over 80: only the allowance of the tie, as in the official examples
    it.each([
        ['parent', 200_000, 18_194], ['grandparent', 100_000, 11_821], ['great_grandparent', 20_000, 1_194], ['child', 200_000, 18_194], ['spouse', 200_000, 21_061],
        ['sibling', 50_000, 12_887], ['uncle_aunt', 20_000, 6_618], ['relative', 20_000, 11_000], ['unrelated', 20_000, 12_000],
    ] as const)('from a %s of %d € costs %d €', (tie, amount, duty) => {
        expect(advise({ tie, amount, giverAged: true }).duty).toBe(duty);
    });

    it('of money within the family is exempt up to 31 865 € more, declared within a month', () => {
        const advice = advise({ tie: 'parent', amount: 131_865 });
        expect(advice).toMatchObject({ duty: 0, verdict: { key: 'giftNoDuty', tone: 'positive' }, declare: { key: 'familyGift', by: '2025-06-12' } });
        expect([figure(advice, 'familyCash'), figure(advice, 'allowance'), figure(advice, 'taxable')]).toEqual([31_865, 100_000, undefined]);
        // An object has the allowance only, and no date to declare it by
        const watch = advise({ kind: 'goods_gift', tie: 'parent', amount: 31_865 });
        expect(figure(watch, 'familyCash')).toBeUndefined();
        expect(watch.declare).toEqual({ key: 'gift' });
    });

    it('keeps that exemption for descendants, or nephews of someone without children', () => {
        expect(figure(advise({ tie: 'uncle_aunt', amount: 10_000 }), 'familyCash')).toBe(10_000);
        for (const over of [{ tie: 'uncle_aunt', giverHasChildren: true }, { tie: 'sibling' }, { tie: 'spouse' }, { tie: 'child' }, { tie: 'unrelated' }] as const) {
            expect(figure(advise({ ...over, amount: 10_000 }), 'familyCash')).toBeUndefined();
        }
    });

    it('is for an adult who receives', () => {
        const toChild = windfall({ tie: 'grandparent', amount: 40_000, memberId: 'child-1' });
        expect(figure(spec.advise(toChild, [], { 'child-1': '2010-02-01' }), 'familyCash')).toBeUndefined();
        expect(figure(spec.advise(toChild, [], { 'child-1': '2007-05-12' }), 'familyCash')).toBe(31_865);
    });

    it('adds up with those of the same person over 15 years, each parent on their own', () => {
        const earlier = windfall({ tie: 'parent', from: 'Anne', amount: 80_000, date: '2020-01-10', giverAged: true });
        const same = advise({ tie: 'parent', from: 'anne ', amount: 80_000, giverAged: true }, [earlier]);
        expect([figure(same, 'allowance'), figure(same, 'taxable')]).toEqual([20_000, 60_000]);
        expect(notes(same)).toContain('earlierGifts');
        expect(advise({ tie: 'parent', from: 'Paul', amount: 80_000, giverAged: true }, [earlier]).duty).toBe(0);
        // Without a name, the app cannot tell them apart and keeps the cautious figure
        expect(figure(advise({ tie: 'parent', amount: 80_000, giverAged: true }, [earlier]), 'allowance')).toBe(20_000);
        // Never counted: another beneficiary, or a later gift
        expect(advise({ tie: 'parent', amount: 80_000, giverAged: true, memberId: 'partner' }, [earlier]).duty).toBe(0);
        expect(advise({ tie: 'parent', amount: 80_000, giverAged: true }, [windfall({ tie: 'parent', amount: 80_000, date: '2025-09-01' })]).duty).toBe(0);
    });

    it('climbs the scale from where the earlier gifts stopped', () => {
        const earlier = windfall({ tie: 'parent', amount: 150_000, date: '2018-03-01', giverAged: true });
        expect(advise({ tie: 'parent', amount: 50_000, giverAged: true }, [earlier]).duty).toBe(10_000);
    });

    it('starts afresh after 15 years, to the day', () => {
        const aunt = windfall({ tie: 'uncle_aunt', amount: 31_865, date: '2015-11-07' });
        expect(figure(advise({ tie: 'uncle_aunt', amount: 31_865, date: '2030-11-07' }, [aunt]), 'familyCash')).toBe(31_865);
        expect(figure(advise({ tie: 'uncle_aunt', amount: 31_865, date: '2030-11-06' }, [aunt]), 'familyCash')).toBeUndefined();
    });

    it('is nothing to declare when it is a present for an occasion', () => {
        const present = advise({ tie: 'unrelated', amount: 300, occasion: true });
        expect(present).toMatchObject({ verdict: { key: 'present', tone: 'positive' }, figures: [] });
        expect(present.declare).toBeUndefined();
        const after = advise({ tie: 'parent', amount: 100_000, giverAged: true }, [windfall({ tie: 'parent', amount: 5_000, date: '2024-12-25', occasion: true })]);
        expect(after.duty).toBe(0);
    });

    it('can wait for the duties above 15 000 €, and says what is left for later', () => {
        expect(notes(advise({ tie: 'unrelated', amount: 20_000 }))).toContain('deferrable');
        expect(notes(advise({ tie: 'unrelated', amount: 15_000 }))).not.toContain('deferrable');
        expect(figure(advise({ tie: 'parent', amount: 40_000, giverAged: true }), 'left')).toBe(60_000);
    });
});

describe('an estate', () => {
    it.each([['sibling', 50_000, 12_887], ['parent', 150_000, 8_194], ['unrelated', 11_594, 6_000], ['grandparent', 1_594, 0], ['uncle_aunt', 17_967, 5_500]] as const)('left by a %s, %d €, costs %d €', (tie, amount, duty) => {
        expect(advise({ kind: 'inheritance', tie, amount }).duty).toBe(duty);
    });

    it('is free between spouses, and declared within six months of the death', () => {
        expect(advise({ kind: 'inheritance', tie: 'spouse', amount: 400_000 })).toMatchObject({ duty: 0, verdict: { key: 'estateSpouse' } });
        const advice = advise({ kind: 'inheritance', tie: 'parent', amount: 60_000, deathDate: '2025-03-31', date: '2025-08-01' });
        expect(advice.declare).toEqual({ key: 'estate', by: '2025-09-30', params: { threshold: 50_000 } });
        expect(advise({ kind: 'inheritance', tie: 'sibling', amount: 60_000 }).declare).toEqual({ key: 'estate', params: { threshold: 3_000 } });
    });

    it('counts the gifts of the last 15 years, not the family gifts of money', () => {
        const gift = windfall({ tie: 'parent', amount: 71_865, date: '2022-01-01' });
        const advice = advise({ kind: 'inheritance', tie: 'parent', amount: 100_000 }, [gift]);
        expect(figure(advice, 'allowance')).toBe(60_000);
        expect(figure(advice, 'taxable')).toBe(40_000);
    });
});

describe('life insurance after a death', () => {
    it('is free up to 152 500 €, for each beneficiary, then 20 % and 31,25 %', () => {
        expect(advise({ kind: 'life_insurance', tie: 'parent', amount: 152_500 })).toMatchObject({ duty: 0, verdict: { key: 'lifeInsuranceNoDuty' } });
        expect(advise({ kind: 'life_insurance', tie: 'unrelated', amount: 252_500 }).duty).toBe(20_000);
        expect(advise({ kind: 'life_insurance', tie: 'parent', amount: 952_500 }).duty).toBe(171_250);
        expect(advise({ kind: 'life_insurance', tie: 'spouse', amount: 952_500 })).toMatchObject({ duty: 0, verdict: { key: 'estateSpouse' } });
    });

    it('adds up the contracts of one person', () => {
        const first = windfall({ kind: 'life_insurance', tie: 'parent', from: 'Anne', amount: 100_000, date: '2025-02-01' });
        expect(advise({ kind: 'life_insurance', tie: 'parent', from: 'Anne', amount: 100_000 }, [first]).duty).toBe(9_500);
    });

    it('gives no figure for what was paid in after 70: the allowance is shared with the others', () => {
        const advice = advise({ kind: 'life_insurance', tie: 'parent', amount: 80_000, lateContributions: true });
        expect(advice).toMatchObject({ verdict: { key: 'lifeInsuranceLate', params: { allowance: 30_500 } }, declare: { key: 'lateLifeInsurance' } });
        expect(advice.duty).toBeUndefined();
    });
});

describe('the rest', () => {
    it('leaves a lottery win out of the return, but not what the money earns', () => {
        const win = advise({ kind: 'gambling', amount: 500_000 });
        expect(win).toMatchObject({ verdict: { key: 'gambling', tone: 'positive' } });
        expect(win.declare).toBeUndefined();
        expect(notes(win)).toContain('earnings');
        expect(advise({ kind: 'gambling', amount: 40_000, professional: true }).verdict).toMatchObject({ key: 'gamblingActivity', tone: 'warning' });
    });

    it('taxes belongings sold above 5 000 €, never furniture or a car', () => {
        expect(advise({ kind: 'sale', amount: 12_000, goods: 'everyday' })).toMatchObject({ verdict: { key: 'saleEveryday', tone: 'positive' } });
        expect(advise({ kind: 'sale', amount: 5_000, goods: 'precious' }).verdict).toEqual({ key: 'saleSmall', tone: 'positive', params: { threshold: 5_000 } });
        expect(advise({ kind: 'sale', amount: 10_000, goods: 'precious' })).toMatchObject({ duty: 650, declare: { key: 'preciousSale', by: '2025-06-12' } });
        // Gold has no threshold
        expect(advise({ kind: 'sale', amount: 2_000, goods: 'metal' })).toMatchObject({ duty: 230, declare: { key: 'preciousSale' } });
        const violin = advise({ kind: 'sale', amount: 10_000, goods: 'other' });
        expect(violin).toMatchObject({ verdict: { key: 'saleGain', tone: 'warning' }, declare: { key: 'otherSale', by: '2025-06-12' } });
        expect(violin.duty).toBeUndefined();
    });

    it('adds only the interest of a loan to the income, and asks for the contract above 5 000 €', () => {
        const repaid = advise({ kind: 'loan_repaid', amount: 6_000, interest: 120 });
        expect(repaid.income).toEqual([{ concept: 'other_investment_income', amount: 120 }]);
        expect(repaid).toMatchObject({ verdict: { key: 'loanInterest', params: { interest: 120 } }, declare: { key: 'loanContract' } });
        const small = advise({ kind: 'loan_received', amount: 5_000 });
        expect(small).toMatchObject({ verdict: { key: 'loanReceived', tone: 'positive' } });
        expect([small.declare, small.income]).toEqual([undefined, undefined]);
    });

    it('asks only what changes the answer', () => {
        expect(spec.questions({ taxYear: '2025', kind: 'cash_gift', tie: 'parent', amount: 1 })).toEqual(['from', 'tie', 'occasion', 'giverAged', 'declared']);
        expect(spec.questions({ taxYear: '2025', kind: 'cash_gift', tie: 'uncle_aunt', amount: 1 })).toContain('giverHasChildren');
        expect(spec.questions({ taxYear: '2025', kind: 'cash_gift', tie: 'parent', amount: 1, occasion: true })).toEqual(['from', 'tie', 'occasion']);
        expect(spec.questions({ taxYear: '2025', kind: 'gambling', amount: 1 })).toEqual(['professional']);
        expect(spec.questions({ taxYear: '2025', kind: 'inheritance', tie: 'parent', amount: 1 })).toEqual(['from', 'tie', 'deathDate', 'declared']);
    });

    it('cites a law and an official page every time', () => {
        for (const kind of spec.kinds) {
            const advice = advise({ kind, tie: 'parent', amount: 9_000 });
            expect(advice.legalRef).toMatch(/^CGI|^BOI/);
            expect(advice.officialUrl).toMatch(/^https:\/\/([a-z-]+\.)*gouv\.fr\//);
        }
    });
});
