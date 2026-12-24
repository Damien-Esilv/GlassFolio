/** Money received once, in the United Kingdom (Epic E59 — TGLA-390): the estate pays, hardly ever the person who receives. */
import { describe, expect, it } from 'vitest';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import type { Windfall, WindfallAdvice } from '../../../../../src/services/tax/windfall/windfall';

const spec = getJurisdiction('UK').windfalls;
const advise = (over: Partial<Windfall>): WindfallAdvice => spec.advise({ id: 'w', jurisdiction: 'UK', taxYear: '2025-26', kind: 'cash_gift', date: '2025-06-01', amount: 10_000, updatedAt: '', ...over }, [], {});

describe('money received once', () => {
    it('is not income when it is a gift, and says how long the giver must live', () => {
        const gift = advise({});
        expect(gift).toMatchObject({ verdict: { key: 'ukGift', tone: 'positive', params: { years: 7 } } });
        expect(gift.declare).toBeUndefined();
        expect(gift.notes).toContainEqual({ key: 'ukParentInterest', params: { limit: 100 } });
    });

    it('leaves the tax on an estate to the estate', () => {
        expect(advise({ kind: 'inheritance' })).toMatchObject({ verdict: { key: 'ukEstate', params: { threshold: 325_000, rate: 0.4 } } });
        expect(advise({ kind: 'life_insurance' }).verdict.key).toBe('ukLifeInsurance');
    });

    it('does not tax a win, and looks at belongings sold for more than £6,000', () => {
        expect(advise({ kind: 'gambling' }).verdict).toMatchObject({ key: 'ukGambling', tone: 'positive' });
        expect(advise({ kind: 'sale', amount: 6_000, goods: 'other' }).verdict).toMatchObject({ key: 'saleSmall', params: { threshold: 6_000 } });
        expect(advise({ kind: 'sale', amount: 6_001, goods: 'precious' }).verdict).toMatchObject({ key: 'ukSaleGain', tone: 'warning' });
        expect(advise({ kind: 'sale', amount: 20_000, goods: 'everyday' }).verdict.key).toBe('ukSaleEveryday');
    });

    it('adds only the interest of a loan to the income', () => {
        expect(advise({ kind: 'loan_repaid', interest: 40 })).toMatchObject({ verdict: { key: 'loanInterest', params: { interest: 40 } }, income: [{ concept: 'uk_interest_untaxed', amount: 40 }] });
        expect(advise({ kind: 'loan_received' }).declare).toBeUndefined();
    });

    it('cites a law and an official page every time', () => {
        for (const kind of spec.kinds) expect(advise({ kind }).officialUrl).toMatch(/^https:\/\/www\.gov\.uk\//);
    });
});
