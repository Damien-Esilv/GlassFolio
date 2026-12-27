/** The whole British bill of a year (Epic E58 — TGLA-382). Expected amounts come from the worked examples of GOV.UK. */
import { describe, expect, it } from 'vitest';
import { computeUkBill, type UkYear } from '../../../../../src/services/tax/jurisdictions/uk/incomeTax';
import { getRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import type { UkParams } from '../../../../../src/services/tax/registry/schema';

const params = getRegistryEntry('UK', '2025-26')!.params as UkParams;
const bill = (year: Partial<UkYear>) => computeUkBill({ nonSavings: 0, savings: 0, dividends: 0, ...year }, params);

describe('computeUkBill', () => {
    it.each([[12_570, 0], [20_000, 1_486], [50_270, 7_540], [60_000, 11_432], [125_140, 42_516], [150_000, 53_703]])('taxes £%d of pay: £%d', (nonSavings, expected) => {
        expect(bill({ nonSavings }).total).toBe(expected);
    });

    it('follows the worked example of the Marriage Allowance: £214 saved', () => {
        const alone = bill({ nonSavings: 11_500 }).total + bill({ nonSavings: 20_000 }).total;
        const giver = bill({ nonSavings: 11_500, marriageAllowance: 'give' });
        const receiver = bill({ nonSavings: 20_000, marriageAllowance: 'receive' });
        expect([giver.total, receiver.total]).toEqual([38, 1_234]);
        expect(alone - giver.total - receiver.total).toBe(214);
    });

    it('refuses the Marriage Allowance to a higher rate taxpayer', () => {
        expect(bill({ nonSavings: 60_000, marriageAllowance: 'receive' }).total).toBe(11_432);
        expect(bill({ nonSavings: 60_000 }).marriageEligible).toBe(false);
    });

    it('charges child benefit by steps of £200, in full from £80,000', () => {
        const charge = (nonSavings: number): number | undefined => bill({ nonSavings, childBenefit: 2_251 }).lines.find(line => line.key === 'ukChildBenefitCharge')?.amount;
        expect(charge(60_100)).toBeUndefined();
        expect(charge(67_600)).toBe(855);
        expect(charge(85_000)).toBe(2_251);
    });

    it('extends the basic rate band by pension payments as box 1 asks for them, relief included, and by Gift Aid grossed up', () => {
        // £8,000 paid is £10,000 in box 1: taxed at 20 % instead of 40 %
        expect(bill({ nonSavings: 70_000 }).total - bill({ nonSavings: 70_000, reliefAtSource: 10_000 }).total).toBe(2_000);
        expect(bill({ nonSavings: 70_000 }).total - bill({ nonSavings: 70_000, giftAid: 8_000 }).total).toBe(2_000);
    });

    it('gives the basic rate on finance costs, up to the profit', () => {
        expect(bill({ nonSavings: 40_000, propertyProfit: 6_000, financeCosts: 5_000 }).total).toBe(5_486 + 1_200 - 1_000);
        expect(bill({ nonSavings: 40_000, propertyProfit: 1_000, financeCosts: 5_000 }).total).toBe(5_486);
    });

    it('asks for payments on account unless little is left or most was taken at source', () => {
        expect(bill({ nonSavings: 40_000, taxPaid: 5_486 }).paymentsOnAccount).toBe(0);
        expect(bill({ nonSavings: 40_000, propertyProfit: 9_000, taxPaid: 5_486 }).paymentsOnAccount).toBe(900);
        expect(bill({ nonSavings: 40_000, propertyProfit: 6_000, taxPaid: 5_486 }).paymentsOnAccount).toBe(0);
    });

    it('refunds what was withheld in excess', () => {
        expect(bill({ nonSavings: 9_000, taxPaid: 320 })).toMatchObject({ total: 0, balance: -320 });
    });
});
