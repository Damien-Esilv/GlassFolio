/** British businesses in the boxes of the SA103 and the SA104 (Epic E63 — TGLA-413, TGLA-419). */
import { describe, expect, it } from 'vitest';
import type { BusinessYear } from '../../../../../src/services/tax/business/businessYear';
import { taxYearWindow } from '../../../../../src/services/tax/core/taxYear';
import { ukBusinessReturn, type UkBusinessOptions, type UkBusinessReturn } from '../../../../../src/services/tax/jurisdictions/uk/businessReturn';
import { resolveRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import type { UkParams } from '../../../../../src/services/tax/registry/schema';

const trade = (amounts: BusinessYear['amounts'], over: Partial<BusinessYear> = {}): BusinessYear =>
    ({ id: 'design', jurisdiction: 'UK', taxYear: '2025-26', name: 'Design', kind: 'trade', amounts, updatedAt: '', ...over });

function prepare(businesses: BusinessYear[], options: Partial<UkBusinessOptions> = {}): UkBusinessReturn {
    const { params, forms } = resolveRegistryEntry('UK', '2025-26')!.entry;
    const result = ukBusinessReturn(businesses, { params: params as UkParams, window: taxYearWindow('UK', '2025-26')!, method: 'actual', ...options });
    // Every figure has its box on its page
    for (const { formId, values } of result.pages) {
        expect(Object.keys(values).filter(concept => !forms.some(box => box.formId === formId && box.concept === concept)), formId).toEqual([]);
    }
    return result;
}

describe('a trade on the short pages (SA103S)', () => {
    it('counts what was bought as an expense, income down to the pound and costs up', () => {
        const result = prepare([trade({ turnover: 12_000.9, otherIncome: 100, goods: 500.1, subcontractors: 200, office: 300, advertising: 50, equipment: 800, interest: 20, bankCharges: 10.5 })]);
        expect(result.pages).toEqual([{
            formId: 'SA103S', key: 'design', title: 'Design', values: {
                trade_accounts_end: '2026-04-05', trade_turnover: 12_000, trade_other_income: 100, trade_goods: 701, trade_office: 300, trade_finance: 31, trade_other_costs: 850, trade_total_costs: 1_882,
                trade_net_profit: 10_218, trade_tax_profit: 10_218, trade_taxable_profit: 10_218,
            },
        }]);
        expect(result).toMatchObject({ profits: 10_218, losses: 0, taxPaid: 0, class2Weeks: 0, class4Exempt: false });
    });

    it('claims capital allowances with traditional accounting: all of the equipment, a share of each pool, or a small pool whole', () => {
        const accruals = { flags: ['accruals' as const] };
        const [page] = prepare([trade({ turnover: 40_000, equipment: 3_000, mainPool: 5_000, specialPool: 800, zeroEmissionCars: 20_000, ownUse: 150, taxWithheld: 640 }, accruals)]).pages;
        expect(page.values).toMatchObject({
            trade_accruals: true, trade_net_profit: 40_000, trade_aia: 3_000, trade_other_capital_allowances: 900, trade_small_pool: 800, trade_zero_emission_cars: 20_000, trade_own_use: 150,
            trade_tax_profit: 15_450, trade_taxable_profit: 15_450, trade_cis: 640,
        });
        expect(page.values).not.toHaveProperty('trade_total_costs');
    });

    it('taxes what a sale brings above the pool', () => {
        expect(prepare([trade({ turnover: 20_000, mainPool: 400, equipmentSold: 1_000 }, { flags: ['accruals'] })]).pages[0].values).toMatchObject({ trade_balancing_charge: 600, trade_tax_profit: 20_600 });
        // Equipment already deducted as an expense: its sale is an income
        expect(prepare([trade({ turnover: 20_000, equipmentSold: 1_000 })]).pages[0].values).toMatchObject({ trade_other_income: 1_000, trade_tax_profit: 21_000 });
    });

    it('uses the losses of earlier years up to the profit, and carries the rest forward', () => {
        const result = prepare([trade({ turnover: 5_000, goods: 1_000, earlierLosses: 6_500 })]);
        expect(result.profits).toBe(0);
        expect(result.pages[0].values).toMatchObject({ trade_tax_profit: 4_000, trade_losses_used: 4_000, trade_loss_carried_forward: 2_500 });
    });

    it('sets a loss against the other income, or carries it forward', () => {
        const losing = [trade({ turnover: 2_000, goods: 6_000, earlierLosses: 100 })];
        expect(prepare(losing)).toMatchObject({ profits: 0, losses: 4_000 });
        expect(prepare(losing).pages[0].values).toMatchObject({ trade_net_loss: 4_000, trade_tax_loss: 4_000, trade_loss_carried_forward: 4_100 });
        expect(prepare(losing, { lossUsed: 3_000 }).pages[0].values).toMatchObject({ trade_loss_against_income: 3_000, trade_loss_carried_forward: 1_100 });
    });

    it('ticks Class 2 only below the small profits threshold, for the weeks of trade', () => {
        const flags = { flags: ['voluntaryClass2' as const, 'class4Exempt' as const] };
        const small = prepare([trade({ turnover: 5_000 }, flags)]);
        expect(small).toMatchObject({ class2Weeks: 53, class4Exempt: true });
        expect(small.pages[0].values).toMatchObject({ class2_voluntary: true, class4_exempt: true });
        expect(prepare([trade({ turnover: 5_000 }, { ...flags, startDate: '2026-03-23' })]).class2Weeks).toBe(2);
        const larger = prepare([trade({ turnover: 9_000 }, flags)]);
        expect(larger.class2Weeks).toBe(0);
        expect(larger.pages[0].values).not.toHaveProperty('class2_voluntary');
    });
});

describe('a trade on the full pages (SA103F)', () => {
    it('is needed from the turnover of the registry, and has a box for every cost', () => {
        const [page] = prepare([trade({ turnover: 90_000, goods: 1_000, subcontractors: 2_000, advertising: 300, interest: 40, bankCharges: 50, badDebts: 60, otherCosts: 70, equipment: 480, mainPool: 10_000, specialPool: 900 })]).pages;
        expect(page.formId).toBe('SA103F');
        expect(page.values).toMatchObject({
            trade_accounts_start: '2025-04-06', trade_accounts_end: '2026-04-05', trade_goods: 1_000, trade_subcontractors: 2_000, trade_advertising: 300, trade_interest: 40, trade_bank_charges: 50,
            trade_bad_debts: 60, trade_other_costs: 550, trade_total_costs: 4_000, trade_net_profit: 86_000, trade_main_pool: 1_800, trade_special_pool: 900, trade_total_capital_allowances: 2_700,
            trade_total_deductions: 2_700, trade_tax_profit: 83_300, trade_adjusted_profit: 83_300, trade_taxable_profit: 83_300,
        });
    });

    it('looks at a whole year of turnover when the business is younger', () => {
        const half = { startDate: '2025-10-06' };
        expect(prepare([trade({ turnover: 46_000 }, half)]).pages[0]).toMatchObject({ formId: 'SA103F', values: { trade_start: '2025-10-06', trade_accounts_start: '2025-10-06' } });
        expect(prepare([trade({ turnover: 44_000 }, half)]).pages[0].formId).toBe('SA103S');
        // Half a year only gives half of the yearly allowance
        expect(prepare([trade({ turnover: 30_000, mainPool: 10_000 }, half)]).pages[0].values).toMatchObject({ trade_other_capital_allowances: 898 });
    });

    it('deducts all that is left in the pools when the business stops', () => {
        const stopped = { endDate: '2025-12-31', flags: ['accruals' as const] };
        const amounts = { mainPool: 5_000, equipment: 1_000, equipmentSold: 2_000 };
        expect(prepare([trade({ turnover: 90_000, ...amounts }, stopped)]).pages[0].values).toMatchObject({ trade_end: '2025-12-31', trade_cessation_allowance: 4_000, trade_total_capital_allowances: 4_000, trade_tax_profit: 86_000 });
        expect(prepare([trade({ turnover: 30_000, ...amounts }, stopped)]).pages[0].values).toMatchObject({ trade_end: '2025-12-31', trade_other_capital_allowances: 4_000 });
    });

    it('shows a loss in both boxes', () => {
        expect(prepare([trade({ turnover: 90_000, goods: 95_000 })], { lossUsed: 5_000 }).pages[0].values).toMatchObject({ trade_net_loss: 5_000, trade_tax_loss: 5_000, trade_adjusted_loss: 5_000, trade_loss_against_income: 5_000 });
    });
});

describe('the trading allowance', () => {
    it('replaces every cost, and is shared between businesses then the other small income', () => {
        const result = prepare([trade({ turnover: 600, goods: 50 }), trade({ turnover: 700, office: 30, mainPool: 500, earlierLosses: 100 }, { id: 'music', name: 'Music' })], { method: 'allowance', misc: 300 });
        expect(result).toMatchObject({ profits: 200, miscTaxable: 300 });
        expect(result.pages.map(({ values }) => values)).toEqual([
            { trade_accounts_end: '2026-04-05', trade_turnover: 600, trade_allowance_used: 600, trade_net_profit: 600 },
            { trade_accounts_end: '2026-04-05', trade_turnover: 700, trade_allowance_used: 400, trade_net_profit: 700, trade_tax_profit: 300, trade_losses_used: 100, trade_taxable_profit: 200 },
        ]);
        expect(prepare([trade({ turnover: 600 })], { method: 'allowance', misc: 900 })).toMatchObject({ profits: 0, miscTaxable: 500 });
    });

    it('comes off after the profit on the full pages', () => {
        expect(prepare([trade({ turnover: 95_000 })], { method: 'allowance' }).pages[0].values).toMatchObject({ trade_allowance_used: 1_000, trade_tax_profit: 95_000, trade_adjusted_profit: 94_000, trade_taxable_profit: 94_000 });
    });

    it('leaves nothing to declare up to its amount, except to get tax back or to pay Class 2', () => {
        expect(prepare([trade({ turnover: 900 })], { method: 'allowance', misc: 100 })).toMatchObject({ profits: 0, miscTaxable: 0, pages: [] });
        expect(prepare([trade({ turnover: 900, taxWithheld: 180 })], { method: 'allowance' })).toMatchObject({ taxPaid: 180, pages: [{ values: { trade_cis: 180 } }] });
        expect(prepare([trade({ turnover: 900 }, { flags: ['voluntaryClass2'] })], { method: 'allowance' }).pages).toHaveLength(1);
    });

    it('is not for the other small income when a business deducts its costs', () => {
        expect(prepare([trade({ turnover: 900 })], { misc: 1_500 }).miscTaxable).toBe(1_500);
        expect(prepare([], { misc: 1_500 }).miscTaxable).toBe(500);
        expect(prepare([trade({ share: 4_000 }, { kind: 'partnership' })], { misc: 1_500 }).miscTaxable).toBe(500);
    });
});

describe('a share of a partnership (SA104S)', () => {
    const partner = (amounts: BusinessYear['amounts'], over: Partial<BusinessYear> = {}): BusinessYear => trade(amounts, { kind: 'partnership', name: 'Smith & Jones', ...over });

    it('copies the partnership statement, whatever the method for the trades', () => {
        const result = prepare([partner({ share: 20_000.7, partnershipInterest: 55, earlierLosses: 1_000, taxWithheld: 300, otherTaxWithheld: 20 }, { startDate: '2025-06-01' })], { method: 'allowance' });
        expect(result).toMatchObject({ profits: 19_000, losses: 0, savings: 55, taxPaid: 320 });
        expect(result.pages).toEqual([{
            formId: 'SA104S', key: 'design', title: 'Smith & Jones', values: {
                partner_start: '2025-06-01', partner_share: 20_000, partner_adjusted_profit: 20_000, partner_losses_used: 1_000, partner_profit_after_losses: 19_000, partner_taxable_profit: 19_000,
                partner_interest: 55, partner_cis: 300, partner_tax: 20,
            },
        }]);
    });

    it('writes a loss with a minus sign, then says what becomes of it', () => {
        const result = prepare([partner({ shareLoss: 3_000 })], { lossUsed: 2_000 });
        expect(result.losses).toBe(3_000);
        expect(result.pages[0].values).toEqual({ partner_share: -3_000, partner_loss: 3_000, partner_loss_against_income: 2_000, partner_loss_carried_forward: 1_000 });
    });
});
