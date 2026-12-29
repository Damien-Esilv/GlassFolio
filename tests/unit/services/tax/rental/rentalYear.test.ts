/** The year of a let property (Epic E58 — TGLA-381): bank operations sorted, loan interest, boxes of each country. */
import { describe, expect, it } from 'vitest';
import type { Liability } from '../../../../../src/types/liabilities';
import { fromDocument, loanCostsOf, suggestOperations, type RentalYear } from '../../../../../src/services/tax/rental/rentalYear';
import { frRentalAmounts } from '../../../../../src/services/tax/jurisdictions/fr/rentalReturn';
import { ukRentalReturn } from '../../../../../src/services/tax/jurisdictions/uk/rentalReturn';

const op = (id: string, rawLabel: string, amount: number, date = '2025-03-05') => ({ id, date, amount, rawLabel });
const rental = (over: Partial<RentalYear> = {}): RentalYear => ({
    id: 'r1', jurisdiction: 'FR', taxYear: '2025', name: 'Studio', kind: 'unfurnished', amounts: {}, updatedAt: '2026-04-01', ...over,
});

describe('bank operations', () => {
    it('sorts what looks like rents and costs of the property, and leaves the rest', () => {
        const rows = suggestOperations([
            op('a', 'VIR SEPA M MARTIN LOYER MARS', 650), op('b', 'VIR SEPA M MARTIN LOYER AVRIL', 650, '2025-04-05'),
            op('c', 'AIRBNB PAYMENTS LUXEMBOURG', 412.5), op('d', 'PRLV DGFIP TAXE FONCIERE', -890), op('e', 'SYNDIC DU PORT APPEL DE FONDS', -210),
            op('f', 'ASSURANCE PNO', -96), op('g', 'VIR SALAIRE ACME', 2100), op('h', 'CARREFOUR', -54), op('i', 'PRLV LOYER RESIDENCE', -700), op('j', 'REMBOURSEMENT TAXE FONCIERE', 40),
        ]);
        expect(rows.map(({ operationId, field, amount }) => [operationId, field, amount])).toEqual([
            ['a', 'rents', 650], ['b', 'rents', 650], ['c', 'rents', 412.5], ['d', 'propertyTax', 890], ['e', 'condominium', 210], ['f', 'insurance', 96],
        ]);
    });
});

describe('documents and loan', () => {
    it("turns an agent's statement into the figures of the property", () => {
        expect(fromDocument({ gross_rents: 9600, management_costs: 672, repair_costs: 410, property_taxes: 890, condominium_provisions: 600, insurance_premiums: 120 }))
            .toEqual({ rents: 9600, management: 672, repairs: 410, propertyTax: 890, condominium: 600, insurance: 120 });
        expect(fromDocument({ property_income: 12000, property_professional_fees: 1200, residential_finance_costs: 3410 })).toEqual({ rents: 12000, management: 1200, loanInterest: 3410 });
    });

    it("adds up a year's interest and insurance, at the user's share of the loan", () => {
        const loan = { id: 'l', ownerId: 'u', name: 'Prêt', kind: 'mortgage', currency: 'EUR', principal: 120_000, annualRate: 3, startDate: '2024-12-05', durationMonths: 240, share: 0.5, events: [], createdAt: '', updatedAt: '' } as unknown as Liability;
        const { interest, insurance } = loanCostsOf(loan, { start: '2025-01-01', end: '2025-12-31' });
        expect(interest).toBeGreaterThan(1_740);
        expect(interest).toBeLessThan(1_790);
        expect(insurance).toBe(0);
    });
});

describe('French boxes', () => {
    it('declares the rents alone under micro-foncier', () => {
        expect(frRentalAmounts([rental({ amounts: { rents: 9_600, management: 700 } })], '2025', { unfurnished: 'micro', furnished: 'micro' }).amounts).toEqual({ micro_property_income: 9_600 });
    });

    it('declares the result of the 2044 under the actual regime, with its lines', () => {
        const { amounts, sheets } = frRentalAmounts([rental({ amounts: { rents: 9_600, management: 700, repairs: 400, propertyTax: 890, insurance: 120, condominium: 600, loanInterest: 1_800, loanInsurance: 200 } })], '2025', { unfurnished: 'real', furnished: 'micro' });
        // 9 600 − (700 + 20 + 400 + 890 + 120 + 600) − 2 000
        expect(amounts).toEqual({ property_income: 4_870 });
        expect(sheets[0].lines).toMatchObject({ gross_rents: 9_600, management_costs: 700, other_management_costs: 20, loan_interest: 2_000, property_result: 4_870 });
    });

    it('splits a loss: up to the cap on the total income, interest on later rents only', () => {
        const { amounts } = frRentalAmounts([rental({ amounts: { rents: 6_000, repairs: 20_000, loanInterest: 7_000 } })], '2025', { unfurnished: 'real', furnished: 'micro' });
        // 6 000 − 7 000 − 20 020: the interest beyond the rents (1 000) stays on rental income
        expect(amounts).toEqual({ property_deficit_on_total_income: 10_700, property_deficit_on_property_income: 21_020 - 10_700 });
    });

    it('uses earlier losses, and never micro above its limit', () => {
        const input = [rental({ amounts: { rents: 16_000, earlierLosses: 3_000 } })];
        const result = frRentalAmounts(input, '2025', { unfurnished: 'micro', furnished: 'micro' });
        expect(result.amounts).toEqual({ property_income: 15_980, earlier_property_deficits: 3_000 });
        expect(result.microAvailable).toMatchObject({ unfurnished: false });
    });

    it('declares furnished lettings by kind, for the person who owns them', () => {
        const input = [rental({ kind: 'longTerm', amounts: { rents: 7_000 } }), rental({ id: 'r2', kind: 'touristUnclassified', holderId: 'partner', amounts: { rents: 3_000 } })];
        expect(frRentalAmounts(input, '2025', { unfurnished: 'micro', furnished: 'micro' }).amounts).toEqual({ furnished_long_term_receipts: 7_000, furnished_tourist_unclassified_receipts_spouse: 3_000 });
        const real = frRentalAmounts([rental({ kind: 'longTerm', amounts: { rents: 7_000, management: 500, loanInterest: 1_000, propertyPrice: 120_000 } })], '2025', { unfurnished: 'micro', furnished: 'real' });
        // 5 500 − 120 000 × 85 % / 30
        expect(real.amounts).toEqual({ furnished_real_profit: 2_100 });
    });
});

describe('British boxes', () => {
    const uk = (amounts: RentalYear['amounts'], kind: RentalYear['kind'] = 'let'): RentalYear[] => [rental({ jurisdiction: 'UK', taxYear: '2025-26', kind, amounts })];

    it('deducts expenses, and keeps finance costs apart', () => {
        expect(ukRentalReturn(uk({ rents: 12_000, management: 1_200, repairs: 350, loanInterest: 3_410 }), '2025-26', 'actual')).toMatchObject({
            profit: 10_450, financeCosts: 3_410,
            amounts: { properties_let: 1, property_income: 12_000, property_professional_fees: 1_200, property_repairs: 350, property_adjusted_profit: 10_450, property_taxable_profit: 10_450, residential_finance_costs: 3_410 },
        });
    });

    it('takes the property allowance instead of every cost', () => {
        const result = ukRentalReturn(uk({ rents: 1_800, repairs: 300 }), '2025-26', 'allowance');
        expect(result).toMatchObject({ profit: 800, financeCosts: 0, amounts: { property_allowance_used: 1_000, property_taxable_profit: 800 } });
        expect(result.amounts.property_repairs).toBeUndefined();
    });

    it('carries a loss forward', () => {
        expect(ukRentalReturn(uk({ rents: 2_000, repairs: 5_000 }), '2025-26', 'actual')).toMatchObject({ profit: 0, amounts: { property_loss: 3_000, property_loss_carried_forward: 3_000 } });
    });
});
