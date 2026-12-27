/**
 * SCPI parts in the French return (Epic E57 — TGLA-396): never micro-foncier on their own, no 2044 when they are the
 * only property income, lines 111 to 114 otherwise, and rents taxed abroad that are not taxed twice.
 * Rules: brochure pratique 2026, pages 157, 158, 323, 341 and 342.
 */
import { describe, expect, it } from 'vitest';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { frDeclaration } from '../../../../../src/services/tax/jurisdictions/fr/declaration';
import { frRentalAmounts } from '../../../../../src/services/tax/jurisdictions/fr/rentalReturn';
import { declarationContext, rental, salary, type ContextInput } from '../../../helpers/declarationContext';

const scpi = (amounts: Parameters<typeof rental>[0] extends infer P ? NonNullable<P> extends { amounts?: infer A } ? A : never : never, over = {}) =>
    rental({ id: 'scpi', name: 'Corum Origin', kind: 'scpi', amounts, ...over });
const bare = rental({ id: 'bare', name: 'Studio', amounts: { rents: 6_000, propertyTax: 500 } });
const micro = { unfurnished: 'micro', furnished: 'micro' } as const;
const real = { unfurnished: 'real', furnished: 'micro' } as const;
const build = (over: ContextInput) => frDeclaration.build(declarationContext({ income: [salary(30_000)], ...over }));
const boxes = (over: ContextInput): Record<string, number> => Object.fromEntries(build(over).forms.flatMap(form => form.boxes.filter(({ kind }) => kind !== 'text').map(({ boxId, amount }) => [boxId, amount])));

describe('SCPI parts alone', () => {
    it('are declared for their result, without micro-foncier or a 2044', () => {
        const result = frRentalAmounts([scpi({ rents: 1_200, otherCosts: 200, loanInterest: 300 })], '2025', micro);
        expect(result.amounts).toEqual({ property_income: 700 });
        expect(result.sheets).toEqual([]);
        expect(result.microAvailable.unfurnished).toBe(false);
    });

    it('offer no choice of regime, and say that the companies go on a note', () => {
        const declaration = build({ rentals: [scpi({ rents: 1_200, otherCosts: 200 })] });
        expect(declaration.choices.map(({ id }) => id)).not.toContain('unfurnished');
        expect(declaration.forms.map(({ formId }) => formId)).not.toContain('2044');
        expect(declaration.checks.map(({ key }) => key)).toContain('scpiNote');
    });

    it('can lose money: the interest only lowers later rents', () => {
        const { amounts } = frRentalAmounts([scpi({ rents: 1_000, otherCosts: 1_500, loanInterest: 1_400 })], '2025', micro);
        expect(amounts).toEqual({ property_deficit_on_total_income: 1_500, property_deficit_on_property_income: 400 });
    });
});

describe('SCPI parts with a home let bare', () => {
    it('go together under micro-foncier, gross', () => {
        const result = frRentalAmounts([bare, scpi({ rents: 1_200, otherCosts: 200 })], '2025', micro);
        expect(result.amounts).toEqual({ micro_property_income: 7_200 });
        expect(result.microAvailable.unfurnished).toBe(true);
    });

    it('count towards the limit of micro-foncier', () => {
        const { microAvailable } = frRentalAmounts([bare, scpi({ rents: 9_001 })], '2025', micro);
        expect(microAvailable.unfurnished).toBe(false);
    });

    it('have their own lines of the 2044, without the flat cost of a home', () => {
        const { amounts, sheets } = frRentalAmounts([bare, scpi({ rents: 1_200, otherCosts: 200, loanInterest: 300 })], '2025', real);
        // 6 000 − 500 − 20, then 1 200 − 200 − 300
        expect(amounts).toEqual({ property_income: 5_480 + 700 });
        expect(sheets.find(({ rentalId }) => rentalId === 'scpi')?.lines).toEqual({ company_gross_income: 1_200, company_costs: 200, company_loan_interest: 300, company_result: 700 });
        const form = build({ rentals: [bare, scpi({ rents: 1_200, otherCosts: 200, loanInterest: 300 })], answers: { amounts: {}, keepApp: [], choices: { unfurnished: 'real' } } }).forms.find(({ formId }) => formId === '2044');
        expect(form?.rows?.find(({ key }) => key === 'scpi')?.boxes.map(({ boxId, amount }) => [boxId, amount])).toEqual([['111', 1_200], ['112', 200], ['113', 300], ['114', 700]]);
    });
});

describe('rents taxed abroad', () => {
    const abroad = scpi({ rents: 2_000, otherCosts: 0, foreignIncome: 2_000 });

    it('are declared, and marked in their own boxes', () => {
        expect(boxes({ rentals: [abroad] })).toMatchObject({ '4BA': 2_000, '4BL': 2_000, '8TK': 2_000 });
        expect(boxes({ rentals: [bare, abroad], answers: { amounts: {}, keepApp: [], choices: { unfurnished: 'micro' } } })).toMatchObject({ '4BE': 8_000, '4BK': 2_000, '8TK': 1_400 });
    });

    it('are not taxed twice, but raise the rate of the rest', () => {
        const without = build({}).tax;
        const withParts = build({ rentals: [abroad] }).tax;
        const french = build({ rentals: [scpi({ rents: 2_000 })] }).tax;
        const amountOf = (key: string): number => withParts.lines.find(line => line.key === key)?.amount ?? 0;
        // Tax of the scale × foreign income ÷ taxable income (27 000 of salary and 2 000 of rents)
        expect(amountOf('treatyCredit')).toBe(-Math.round(amountOf('grossTax') * 2_000 / 29_000));
        expect(withParts.total).toBeGreaterThan(without.total);
        expect(withParts.total - without.total).toBeLessThan((french.total - without.total) / 2);
        expect(french.total - without.total).toBeGreaterThan(400);
        // No social contributions on them either
        expect(withParts.lines.find(({ key }) => key === 'socialContributions')).toBeUndefined();
    });

    it('never exceed what the parts bring in', () => {
        expect(frRentalAmounts([scpi({ rents: 1_000, otherCosts: 100, foreignIncome: 5_000 })], '2025', micro).amounts).toEqual({ property_income: 900, foreign_property_income: 900, income_with_french_tax_credit: 900 });
    });
});

describe('the figures asked for', () => {
    it('are those of the statement of the management company', () => {
        const module = getJurisdiction('FR');
        expect(module.rentalKinds).toContain('scpi');
        expect(module.rentalFields('scpi')).toEqual(['rents', 'otherCosts', 'loanInterest', 'loanInsurance', 'foreignIncome', 'earlierLosses']);
        expect(getJurisdiction('UK').rentalKinds).not.toContain('scpi');
    });
});
