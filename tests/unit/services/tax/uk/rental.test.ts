/**
 * Letting in the UK (TGLA-364), 2025–26: personal allowance £12,570, basic band £37,700 at 20 %, then 40 %.
 * Figures worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { compareUkRental } from '../../../../../src/services/tax/jurisdictions/uk/rental';

const let12k = {
    kind: 'let' as const, rents: 12000, expenses: 2000, financeCosts: 3000,
    replacements: [
        { label: 'Sofa', cost: 800, hasReceipt: true },
        { label: 'Fridge', cost: 400, hasReceipt: true },
        { label: 'Rug', cost: 150, hasReceipt: false },
    ],
};

describe('compareUkRental', () => {
    it('deducts replaced furniture and gives the 20 % credit on mortgage interest (basic-rate taxpayer)', () => {
        const result = compareUkRental({ ...let12k, otherIncome: 30000 }, '2025-26');
        // £12,000 − £2,000 − £1,200 = £8,800 at 20 % = £1,760, less 20 % × £3,000 = £600
        expect(result.actual).toMatchObject({ profit: 8800, financeCostCredit: 600, tax: 1160, financeCostsCarried: 0 });
        // Property allowance: £12,000 − £1,000 = £11,000 at 20 %, no finance credit
        expect(result.allowance).toMatchObject({ profit: 11000, tax: 2200 });
        expect(result).toMatchObject({ best: 'actual', saving: 1040, itemsWithoutReceipt: 1 });
    });

    it('limits the interest relief to the basic rate for a higher-rate taxpayer', () => {
        const result = compareUkRental({ ...let12k, otherIncome: 60000 }, '2025-26');
        // £8,800 at 40 % = £3,520, less £600
        expect(result.actual.tax).toBe(2920);
    });

    it('uses the Scottish bands for a Scottish taxpayer', () => {
        // £8,800 on top of £50,000 at 42 % = £3,696, less £600
        expect(compareUkRental({ ...let12k, otherIncome: 50_000, scottish: true }, '2025-26').actual.tax).toBe(3_096);
    });

    it('applies rent-a-room to a lodger', () => {
        const above = compareUkRental({ kind: 'lodger', rents: 9000, expenses: 1000, financeCosts: 0, otherIncome: 30000 }, '2025-26');
        // Actual: £8,000 at 20 % = £1,600; rent-a-room: £9,000 − £7,500 = £1,500 at 20 % = £300
        expect(above).toMatchObject({ best: 'allowance', saving: 1300 });
        expect(above.allowance.tax).toBe(300);
        expect(compareUkRental({ kind: 'lodger', rents: 7000, expenses: 0, financeCosts: 0, otherIncome: 30000 }, '2025-26').allowance.tax).toBe(0);
    });
});
