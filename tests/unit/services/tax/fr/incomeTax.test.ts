/**
 * The whole French income tax, in the order of the official calculation sheet (Epic E58 — TGLA-382). Expected amounts
 * come from the tables and examples of the 2026 and 2025 practical guides of the tax administration.
 */
import { describe, expect, it } from 'vitest';
import { computeFrIncomeTax, type FrReturn } from '../../../../../src/services/tax/jurisdictions/fr/incomeTax';
import { frShares, type FrShares } from '../../../../../src/services/tax/jurisdictions/fr/household';
import { getRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import type { FrParams } from '../../../../../src/services/tax/registry/schema';

const params = (year: string): FrParams => getRegistryEntry('FR', year)!.params as FrParams;
const plain = (shares: number, base: 1 | 2, extra: Partial<FrShares> = {}): FrShares =>
    ({ shares, base, ordinaryHalves: (shares - base) * 2, loneParentHalves: 0, disabilityHalves: 0, formerLoneParent: false, widowed: false, survivor: false, ...extra });
const family = (facts: { couple?: boolean; livesAlone?: boolean; widowedWithDependants?: boolean; survivor?: boolean; children: number }): FrShares => frShares({
    couple: false, survivor: false, widowedWithDependants: false, exclusive: facts.children, shared: 0, disabledExclusive: 0, disabledShared: 0, disabledOthers: 0,
    livesAlone: false, formerSingleParent: false, disabled: false, partnerDisabled: false, ...facts,
});
const single = plain(1, 1);
const couple = plain(2, 2);
const ret = (shares: FrShares, amounts: Record<string, number>, extra: Partial<FrReturn> = {}): FrReturn =>
    ({ shares, couple: shares.base === 2, amounts, progressiveScale: false, cryptoProgressiveScale: false, ...extra });
/** Income already net of every deduction */
const net = (income: number): Record<string, number> => ({ other_income: income });
const tax = (shares: FrShares, income: number, year = '2025'): number => computeFrIncomeTax(ret(shares, net(income)), params(year)).incomeTax;

describe('barème, family quotient and décote', () => {
    it.each([[20_000, 445], [25_000, 1_244], [30_000, 2_104], [50_000, 8_104], [100_000, 24_801], [200_000, 66_524]])('one share, %d € → %d €', (income, expected) => {
        expect(tax(single, income)).toBe(expected);
    });

    it('matches the worked examples of the guide', () => {
        // Before the décote, then after it
        const gross = (year: string): number => computeFrIncomeTax(ret(plain(3, 2), net(54_000)), params(year)).lines.find(({ key }) => key === 'grossTax')!.amount;
        expect([gross('2025'), gross('2024')]).toEqual([2_112, 2_146]);
        expect(tax(plain(3, 2), 54_000)).toBe(2_112 - 527);
    });

    it.each([[40_000, 3_297], [60_000, 9_297]])('single with one child living as a couple, 1.5 shares, %d € → %d €', (income, expected) => {
        expect(tax(plain(1.5, 1), income)).toBe(expected);
    });

    it.each([[30_000, 189], [45_000, 2_398], [50_000, 3_842], [80_000, 12_842]])('lone parent of one child, 2 shares, %d € → %d €', (income, expected) => {
        expect(tax(family({ livesAlone: true, children: 1 }), income)).toBe(expected);
    });

    it.each([[51_000, 2_420], [80_000, 11_035]])('lone parent of two children, 2.5 shares, %d € → %d €', (income, expected) => {
        expect(tax(family({ livesAlone: true, children: 2 }), income)).toBe(expected);
    });

    it.each([[25_000, 317], [30_000, 1_116], [33_000, 1_899], [38_000, 3_425], [100_000, 23_722]])('alone after raising a child alone, %d € → %d €', (income, expected) => {
        expect(tax(plain(1.5, 1, { ordinaryHalves: 0, formerLoneParent: true }), income)).toBe(expected);
    });

    it.each([[1, 2_750], [2, 2_112], [3, 317]])('widowed with %d children, 54 000 € → %d €', (children, expected) => {
        expect(tax(family({ widowedWithDependants: true, children }), 54_000)).toBe(expected);
    });

    it('caps the benefit of a widowed parent later than the ordinary one', () => {
        expect(tax(family({ widowedWithDependants: true, children: 1 }), 95_000)).toBe(15_319);
        expect(tax(family({ widowedWithDependants: true, children: 2 }), 95_000)).toBe(13_512);
    });

    it('starts at the thresholds of the guide', () => {
        expect(tax(single, 17_214)).toBe(0);
        expect(tax(couple, 32_487)).toBe(0);
        expect(tax(plain(3, 2), 44_087)).toBe(0);
        // Under 61 € the tax is not collected
        expect(tax(single, 17_590)).toBe(0);
        expect(tax(single, 17_596)).toBeGreaterThanOrEqual(61);
        expect(tax(couple, 32_869)).toBeGreaterThanOrEqual(61);
        expect(tax(single, 17_066, '2024')).toBe(0);
        expect(tax(couple, 32_581, '2024')).toBeGreaterThanOrEqual(61);
    });

    it('lowers the tax overseas, up to its cap', () => {
        expect(computeFrIncomeTax(ret(single, net(30_000), { overseas: 'standard' }), params('2025')).incomeTax).toBe(1_473 - 230);
        expect(computeFrIncomeTax(ret(single, net(100_000), { overseas: 'remote' }), params('2025')).incomeTax).toBe(24_801 - 4_050);
    });
});

describe('income, charges and allowances', () => {
    it('deducts 10 % or actual costs for each person', () => {
        const flat = computeFrIncomeTax(ret(couple, { salaries: 30_000, salaries_spouse: 20_000 }), params('2025'));
        expect(flat.taxableIncome).toBe(45_000);
        const actual = computeFrIncomeTax(ret(couple, { salaries: 30_000, salaries_spouse: 20_000, actual_expenses_spouse: 5_000 }), params('2025'));
        expect(actual.taxableIncome).toBe(42_000);
    });

    it('sets a rental loss and charges against the total income', () => {
        const result = computeFrIncomeTax(ret(single, { salaries: 40_000, property_deficit_on_total_income: 3_000, support_adult_child_1: 9_000, deductible_csg: 100 }), params('2025'));
        // 36 000 − 3 000 − 6 855 (capped) − 100
        expect(result.taxableIncome).toBe(26_045);
    });

    it('limits retirement savings to the limit of the notice, shared when asked', () => {
        const amounts = { salaries: 60_000, retirement_savings: 9_000, retirement_savings_cap: 6_000, retirement_savings_cap_spouse: 5_000 };
        expect(computeFrIncomeTax(ret(couple, amounts), params('2025')).taxableIncome).toBe(48_000);
        expect(computeFrIncomeTax(ret(couple, { ...amounts, retirement_savings_shared_cap: 1 }), params('2025')).taxableIncome).toBe(45_000);
    });

    it('takes the micro allowances off rents, and earlier losses off actual profits only', () => {
        expect(computeFrIncomeTax(ret(single, { micro_property_income: 10_000 }), params('2025')).taxableIncome).toBe(7_000);
        expect(computeFrIncomeTax(ret(single, { property_income: 3_000, earlier_property_deficits: 5_000 }), params('2025')).taxableIncome).toBe(0);
        expect(computeFrIncomeTax(ret(single, { furnished_long_term_receipts: 8_000 }), params('2025')).taxableIncome).toBe(4_000);
    });

    it('gives the allowance of people over 65 on low incomes', () => {
        expect(computeFrIncomeTax(ret(single, net(17_000), { seniors: 1 }), params('2025')).taxableIncome).toBe(17_000 - 2_822);
        expect(computeFrIncomeTax(ret(couple, net(28_000), { seniors: 2 }), params('2025')).taxableIncome).toBe(28_000 - 2 * 1_411);
        expect(computeFrIncomeTax(ret(single, net(30_000), { seniors: 1 }), params('2025')).taxableIncome).toBe(30_000);
    });
});

describe('investments', () => {
    const invested = { salaries: 10_000, dividends_with_allowance: 1_000, other_investment_income: 500, securities_net_gain: 2_000, income_already_taxed_social_deductible_csg: 1_500, advance_flat_tax_paid: 192 };

    it('taxes them at the flat rate, with the social contributions the notice asks for', () => {
        const result = computeFrIncomeTax(ret(single, invested), params('2025'));
        expect(result.incomeTax).toBe(448);
        // Dividends and interest were already levied: only the gain is left, at 18.6 %
        expect(result.socialContributions).toBe(372);
        expect(result.alreadyPaid.find(({ key }) => key === 'advanceFlatTax')?.amount).toBe(192);
        expect(result.balance).toBe(448 + 372 - 192);
    });

    it('taxes them with the rest of the income under the progressive scale', () => {
        const result = computeFrIncomeTax(ret(single, invested, { progressiveScale: true }), params('2025'));
        // 9 000 + 600 + 500 + 2 000 − 6.8 % of 1 500
        expect(result.taxableIncome).toBe(11_998);
        expect(result.incomeTax).toBe(0);
        expect(result.balance).toBe(372 - 192);
    });

    it('keeps the option of digital assets apart', () => {
        const amounts = { crypto_net_gain: 5_000 };
        expect(computeFrIncomeTax(ret(single, amounts), params('2025'))).toMatchObject({ incomeTax: 640, socialContributions: 930 });
        expect(computeFrIncomeTax(ret(single, amounts, { cryptoProgressiveScale: true }), params('2025'))).toMatchObject({ incomeTax: 0, socialContributions: 930 });
    });
});

describe('reductions, credits and balance', () => {
    it('limits reductions to the tax, and refunds credits', () => {
        const donor = computeFrIncomeTax(ret(single, { ...net(20_000), donations: 1_000 }), params('2025'));
        expect(donor.incomeTax).toBe(0);
        const helped = computeFrIncomeTax(ret(single, { ...net(20_000), home_services: 2_000 }), params('2025'));
        expect(helped.incomeTax).toBe(445 - 1_000);
        expect(helped.balance).toBe(-555);
    });

    it('caps donations to people in need, the rest following the general rate', () => {
        const at = (amounts: Record<string, number>): number => 8_104 - computeFrIncomeTax(ret(single, { ...net(50_000), ...amounts }), params('2025')).incomeTax;
        expect(at({ aid_donations: 1_400 })).toBe(750 + 264);
        expect(at({ aid_donations_raised_cap: 1_400 })).toBe(1_050);
        // The raised cap includes what was given before it
        expect(at({ aid_donations: 1_500, aid_donations_raised_cap: 1_200 })).toBe(1_500 + 462);
    });

    it('credits childcare, union dues and school costs', () => {
        const parents = family({ couple: true, children: 2 });
        const before = tax(parents, 90_000);
        const at = (amounts: Record<string, number>): number => before - computeFrIncomeTax(ret(parents, { ...net(90_000), ...amounts }), params('2025')).incomeTax;
        expect(at({ childcare_child_1: 5_000, childcare_shared_child_1: 5_000 })).toBe(1_750 + 875);
        expect(at({ lower_secondary_children: 1, higher_education_shared_children: 1 })).toBe(153);
        const salaried = (extra: Record<string, number>): number => computeFrIncomeTax(ret(single, { salaries: 40_000, ...extra }), params('2025')).incomeTax;
        expect(salaried({}) - salaried({ union_dues: 600 })).toBe(264);
        // Actual costs already include them
        expect(salaried({ actual_expenses: 4_000 }) - salaried({ actual_expenses: 4_000, union_dues: 600 })).toBe(0);
    });

    it('subtracts what was withheld, and adds back the January advance', () => {
        const result = computeFrIncomeTax(ret(single, { ...net(30_000), withholding_tax: 2_300, tax_instalments: 50, credits_advance: 200 }), params('2025'));
        expect(result.balance).toBe(2_104 - 2_300 - 50 + 200);
    });
});

describe('high incomes', () => {
    it('adds the contribution on high incomes', () => {
        const result = computeFrIncomeTax(ret(single, net(300_000)), params('2025'));
        expect(result.referenceIncome).toBe(300_000);
        expect(result.highIncomeContribution).toBe(1_500);
    });

    it('brings very lightly taxed high incomes to the minimum', () => {
        const result = computeFrIncomeTax(ret(single, { dividends_with_allowance: 400_000 }), params('2025'));
        // 20 % of 400 000 − (51 200 + 4 500)
        expect(result.highIncomeMinimum).toBe(24_300);
    });
});

it('explains every line, in order', () => {
    const result = computeFrIncomeTax(ret(couple, { salaries: 40_000, donations: 100, crypto_net_gain: 1_000, withholding_tax: 900 }), params('2025'));
    expect(result.lines.map(({ key }) => key)).toEqual(['netIncome', 'taxableIncome', 'grossTax', 'discount', 'reductions', 'flatTax', 'incomeTax', 'socialContributions']);
    expect(result.marginalRate).toBe(0.11);
});

describe('earlier property losses', () => {
    it('come off rental income under micro-foncier too', () => {
        const taxable = (amounts: Record<string, number>): number => computeFrIncomeTax(ret(single, amounts), params('2025')).taxableIncome;
        expect(taxable({ micro_property_income: 10_000, earlier_property_deficits: 3_000 })).toBe(4_000);
        expect(taxable({ property_income: 1_000, earlier_property_deficits: 3_000 })).toBe(0);
    });
});

describe('a couple that ends (TGLA-388)', () => {
    // Worked examples of the 2026 guide, p. 252
    it.each([
        ['the first of two years, above the cap', { divorce_settlement_paid: 6_000, divorce_settlement_total: 36_000 }, 1_271],
        ['what is left for the second year', { divorce_settlement_carried: 25_417 }, 6_354],
        ['the first of two years, under the cap', { divorce_settlement_paid: 2_800, divorce_settlement_total: 28_000 }, 700],
        ['paid at once, above the cap', { divorce_settlement_paid: 40_000, divorce_settlement_total: 40_000 }, 7_625],
        ['a pension turned into capital, paid at once', { divorce_settlement_paid: 40_000, divorce_settlement_total: 50_000, divorce_settlement_converted: 40_000 }, 6_100],
        ['a total left blank', { divorce_settlement_paid: 10_000 }, 2_500],
    ])('takes 25 %% off a settlement paid in cash: %s', (_name, amounts, expected) => {
        const line = computeFrIncomeTax(ret(single, { ...net(100_000), ...amounts }), params('2025')).lines.find(({ key }) => key === 'reductions');
        expect(line?.amount).toBe(-expected);
    });

    it('gives the survivor the shares of the couple, and the allowances of one person', () => {
        const survivor = family({ survivor: true, children: 1 });
        // The scale and the cap of a couple with one child (2.5 shares measured from 2)…
        const gross = (shares: FrShares, isCouple: boolean, income: number): number => {
            const result = computeFrIncomeTax({ ...ret(shares, net(income)), couple: isCouple }, params('2025'));
            return result.lines.filter(({ key }) => key === 'grossTax' || key === 'quotientCap').reduce((sum, { amount }) => sum + amount, 0);
        };
        const together = family({ couple: true, children: 1 });
        for (const income of [40_000, 95_000, 180_000]) expect(gross(survivor, false, income)).toBe(gross(together, true, income));
        // …but the discount of a single person, which is smaller
        const discount = (isCouple: boolean, shares: FrShares): number => computeFrIncomeTax({ ...ret(shares, net(40_000)), couple: isCouple }, params('2025')).incomeTax;
        expect(discount(false, survivor)).toBeGreaterThan(discount(true, together));
    });
});
