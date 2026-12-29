/**
 * Letting regimes in France (TGLA-364), income 2025, one share and €40,000 of other income: the marginal rate is 30 %.
 * Social levies: 17.2 % on unfurnished rents, 18.6 % on furnished receipts. Figures worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { compareRentalRegimes, type RentalInput } from '../../../../../src/services/tax/jurisdictions/fr/rental';

const household = { otherIncome: 40000, shares: 1 };

describe('compareRentalRegimes — unfurnished', () => {
    it('prefers the real regime when costs exceed the 30 % allowance', () => {
        const result = compareRentalRegimes({ kind: 'unfurnished', rents: 12000, charges: 2000, loanInterest: 3000, works: 0, ...household }, '2025');
        // Micro: €12,000 × 70 % = €8,400 → 30 % + 17.2 % = €2,520 + €1,444.80
        expect(result.micro).toMatchObject({ available: true, taxableIncome: 8400, incomeTax: 2520, socialContributions: 1444.8, total: 3964.8 });
        // Real: €12,000 − €3,000 − €2,000 = €7,000 → €2,100 + €1,204
        expect(result.real).toMatchObject({ taxableIncome: 7000, incomeTax: 2100, socialContributions: 1204, total: 3304 });
        expect(result).toMatchObject({ best: 'real', saving: 660.8 });
    });

    it('sets a property deficit against the total income up to €10,700 and carries the rest forward', () => {
        const result = compareRentalRegimes({ kind: 'unfurnished', rents: 10000, charges: 1000, loanInterest: 4000, works: 20000, ...household }, '2025');
        // €10,000 − €4,000 − €21,000 = −€15,000; interest is covered by rents, so all €15,000 comes from other costs
        // €10,700 lowers the income from €40,000 to €29,300: €10,421 at 30 % + €279 at 11 % = €3,156.99 saved
        expect(result.real).toMatchObject({ taxableIncome: 0, globalDeficit: 10700, carriedForward: 4300, incomeTax: -3156.99, socialContributions: 0 });
        expect(result).toMatchObject({ best: 'real', saving: 6460.99 });
    });

    it('doubles the cap for energy-renovation works', () => {
        const result = compareRentalRegimes({ kind: 'unfurnished', rents: 10000, charges: 1000, loanInterest: 4000, works: 0, energyWorks: 20000, ...household }, '2025');
        expect(result.real).toMatchObject({ globalDeficit: 15000, carriedForward: 0 });
    });
});

describe('compareRentalRegimes — furnished (LMNP)', () => {
    const lmnp: RentalInput = {
        kind: 'longTerm', rents: 12000, charges: 1500, loanInterest: 2500, works: 0, propertyPrice: 200000, ...household,
        furniture: [
            { label: 'Canapé', cost: 1200, hasInvoice: true },
            { label: 'Four', cost: 450, hasInvoice: true },
            { label: 'Lave-linge', cost: 600, years: 5, hasInvoice: true },
            { label: 'Télévision', cost: 800, hasInvoice: false },
        ],
    };

    it('depreciates the building and the furniture, expenses the oven and leaves out what has no invoice', () => {
        const result = compareRentalRegimes(lmnp, '2025');
        // Building: €200,000 × 85 % / 30 = €5,666.67; sofa €1,200 / 7 = €171.43; washing machine €600 / 5 = €120
        expect(result.real.depreciation).toEqual({ building: 5666.67, furniture: 291.43, smallEquipment: 450, used: 5958.1 });
        // €12,000 − €1,500 − €2,500 − €450 = €7,550; less €5,958.10 = €1,591.90 → 30 % + 18.6 %
        expect(result.real).toMatchObject({ taxableIncome: 1591.9, incomeTax: 477.57, socialContributions: 296.09, total: 773.67, carriedForward: 0 });
        // Micro-BIC: €12,000 × 50 % = €6,000 → €1,800 + €1,116
        expect(result.micro.total).toBe(2916);
        expect(result).toMatchObject({ best: 'real', saving: 2142.33, itemsWithoutInvoice: 1, mayBeProfessional: false });
    });

    it('carries unused depreciation forward instead of creating a loss', () => {
        const result = compareRentalRegimes({ ...lmnp, rents: 8000 }, '2025');
        // €8,000 − €4,450 = €3,550 of income, all absorbed; €5,958.10 − €3,550 = €2,408.10 left for later years
        expect(result.real).toMatchObject({ taxableIncome: 0, carriedForward: 2408.1 });
    });

    it('closes micro-BIC to an unclassified tourist let above €15,000 from 2025 (loi Le Meur)', () => {
        const result = compareRentalRegimes({ ...lmnp, kind: 'touristUnclassified', rents: 20000 }, '2025');
        expect(result.micro.available).toBe(false);
        expect(result).toMatchObject({ best: 'real', saving: 0 });
    });
});
