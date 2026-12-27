/** French businesses in the boxes of the 2042-C-PRO (Epic E63 — TGLA-414, TGLA-416). */
import { describe, expect, it } from 'vitest';
import { frBusinessAmounts, frMicroLimits, asMicro } from '../../../../../src/services/tax/jurisdictions/fr/businessReturn';
import { resolveRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import type { FrParams } from '../../../../../src/services/tax/registry/schema';
import { business } from '../../../helpers/declarationContext';

const { params: rules, forms } = resolveRegistryEntry('FR', '2025')!.entry;
const params = rules as FrParams;
const columnOf = (holder: string): string => (holder === 'self' ? '' : holder === 'partner' ? '_spouse' : '_dependant_1');
const amounts = (...list: Array<ReturnType<typeof business>>): Record<string, number> => {
    const result = frBusinessAmounts(list, params, columnOf);
    const known = new Set(forms.map(({ concept }) => concept));
    expect(Object.keys(result).filter(concept => !known.has(concept) && !concept.startsWith('farm_micro_average'))).toEqual([]);
    return result;
};

describe('a micro-business', () => {
    it('puts each nature of receipts in its box, and adds up those of the same person', () => {
        expect(amounts(business({ amounts: { sales: 1_000, services: 8_000, liberal: 500 } }), business({ id: 'c', amounts: { services: 2_000 } })))
            .toEqual({ micro_sales_receipts: 1_000, micro_services_receipts: 10_000, micro_liberal_receipts: 500 });
    });
    it('has a column per person, and halves what a couple owns together', () => {
        expect(amounts(business({ holderId: 'child-1', amounts: { liberal: 3_000 } }), business({ holderId: 'joint', amounts: { sales: 4_000 } })))
            .toEqual({ micro_liberal_receipts_dependant_1: 3_000, micro_sales_receipts: 2_000, micro_sales_receipts_spouse: 2_000 });
    });
    it('has other boxes when the tax is paid on receipts, or when it is not the usual job', () => {
        expect(amounts(business({ flags: ['flatTax'], amounts: { liberal: 20_000 } }))).toEqual({ flat_tax_liberal_receipts: 20_000 });
        expect(amounts(business({ flags: ['occasional'], amounts: { services: 900 } }))).toEqual({ occasional_services_receipts: 900 });
    });
    it('pays social contributions with the return when Urssaf takes none', () => {
        expect(amounts(business({ flags: ['occasional', 'noContributions'], amounts: { services: 900, liberal: 1_000 } })))
            .toEqual({ occasional_services_receipts: 900, occasional_liberal_receipts: 1_000, self_employed_social_base: 1_110 });
    });
});

describe('a business with accounts', () => {
    it('declares its profit or its loss', () => {
        expect(amounts(business({ kind: 'commercial', amounts: { sales: 40_000, services: 5_000, goods: 20_000, contributions: 4_000, depreciation: 1_000.4 } }))).toEqual({ trade_profit: 19_999.6 });
        expect(amounts(business({ kind: 'liberal', holderId: 'partner', amounts: { turnover: 10_000, premises: 12_500 } }))).toEqual({ liberal_loss_spouse: 2_500 });
        expect(amounts(business({ kind: 'liberal', flags: ['occasional'], amounts: { turnover: 3_000, fees: 500 } }))).toEqual({ occasional_liberal_profit: 2_500 });
        expect(amounts(business({ kind: 'farm', amounts: { turnover: 30_000, goods: 42_000 } }))).toEqual({ farm_loss: 12_000 });
    });
    it('adds up several of the same kind before choosing the box', () => {
        expect(amounts(business({ kind: 'commercial', amounts: { sales: 10_000 } }), business({ id: 'c', kind: 'commercial', amounts: { goods: 4_000 } }))).toEqual({ trade_profit: 6_000 });
    });
    it('keeps the losses of earlier years for the income they may reduce', () => {
        expect(amounts(business({ kind: 'commercial', amounts: { earlierLosses: 700 } }))).toEqual({ earlier_global_deficits: 700 });
        expect(amounts(business({ kind: 'commercial', flags: ['occasional'], amounts: { earlierLosses: 700 } }))).toEqual({ earlier_occasional_trade_losses: 700 });
        expect(amounts(business({ kind: 'liberal', flags: ['occasional'], amounts: { earlierLosses: 700 } }))).toEqual({ earlier_occasional_liberal_losses: 700 });
        expect(amounts(business({ kind: 'farm', amounts: { earlierLosses: 700 } }))).toEqual({ earlier_farm_losses: 700 });
    });
});

describe('a farm under micro-BA', () => {
    const receipts = { receipts: 30_000, receiptsLastYear: 24_000, receiptsTwoYearsAgo: 18_000 };
    it('declares the receipts of the year, and is taxed on the average of three', () => {
        expect(amounts(business({ kind: 'microFarm', amounts: { ...receipts, timber: 120 } }))).toEqual({ farm_micro_receipts: 30_000, farm_micro_average: 24_000, farm_timber: 120 });
    });
    it('averages the years there are, and only this one when it has just begun', () => {
        expect(amounts(business({ kind: 'microFarm', amounts: { receipts: 30_000, receiptsLastYear: 20_000 } })).farm_micro_average).toBe(25_000);
        expect(amounts(business({ kind: 'microFarm', startDate: '2025-03-01', amounts: receipts })).farm_micro_average).toBe(30_000);
    });
});

describe('the limits of the micro regime', () => {
    const year = (taxYear: string, sales: number, services = 0, over = {}): ReturnType<typeof business> => business({ taxYear, amounts: { sales, services }, ...over });
    it('allows one year above the limit, not two in a row', () => {
        expect(frMicroLimits([year('2025', 100_000)], [])).toEqual([]);
        expect(frMicroLimits([year('2025', 200_000)], [])).toEqual([{ key: 'microOver', memberId: 'self', params: { amount: 200_000, limit: 188_700, year: '2026' } }]);
        expect(frMicroLimits([year('2025', 200_000)], [year('2024', 190_000)])).toEqual([{ key: 'microOverTwice', memberId: 'self', params: { amount: 200_000, limit: 188_700, year: '2026' } }]);
        expect(frMicroLimits([year('2025', 1_000)], [year('2024', 190_000), year('2023', 190_000)])).toEqual([{ key: 'microLost', memberId: 'self', params: { year: '2025' } }]);
    });
    it('has a lower limit for services inside the whole, and counts a liberal activity apart', () => {
        expect(frMicroLimits([year('2025', 100_000, 80_000)], [])[0].params).toMatchObject({ amount: 80_000, limit: 77_700 });
        expect(frMicroLimits([business({ amounts: { sales: 180_000, liberal: 70_000 } })], [])).toEqual([]);
    });
    it('counts a first year in proportion to its days', () => {
        // Half a year: 184 days out of 365
        expect(frMicroLimits([year('2025', 0, 50_000, { startDate: '2025-07-01' })], [])[0]).toMatchObject({ key: 'microOver', params: { amount: 99_185 } });
    });
    it('looks at the average of a farm', () => {
        expect(frMicroLimits([business({ kind: 'microFarm', amounts: { receipts: 200_000 } })], [])[0]).toMatchObject({ key: 'microFarmOver', params: { amount: 200_000, limit: params.farm.microThreshold.value } });
    });
});

describe('the same business under the micro regime', () => {
    it('keeps its receipts by nature, when they are under the limit', () => {
        expect(asMicro([business({ kind: 'commercial', flags: ['occasional'], amounts: { sales: 5_000, services: 2_000, otherIncome: 100, goods: 900 } })], params))
            .toEqual([business({ kind: 'micro', flags: ['occasional'], amounts: { sales: 5_000, services: 2_100 } })]);
        expect(asMicro([business({ kind: 'liberal', amounts: { turnover: 5_000, fees: 10 } })], params)?.[0]).toMatchObject({ kind: 'micro', amounts: { liberal: 5_000 } });
        expect(asMicro([business({ kind: 'farm', amounts: { turnover: 5_000 } })], params)?.[0]).toMatchObject({ kind: 'microFarm', amounts: { receipts: 5_000 } });
    });
    it('keeps the losses of earlier years', () => {
        const micro = asMicro([business({ kind: 'commercial', amounts: { sales: 5_000, earlierLosses: 300 } })], params)!;
        expect(amounts(...micro)).toEqual({ micro_sales_receipts: 5_000, earlier_global_deficits: 300 });
    });
    it('is not open above the limit, nor when nothing has accounts', () => {
        expect(asMicro([business({ kind: 'liberal', amounts: { turnover: 90_000 } })], params)).toBeNull();
        expect(asMicro([business({ amounts: { liberal: 10 } })], params)).toBeNull();
    });
});
