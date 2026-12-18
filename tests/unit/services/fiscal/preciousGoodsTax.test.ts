/**
 * Sale of precious metals and precious objects (TGLA-284): taxe forfaitaire against the gains regime.
 * Rates: BOI-RPPM-PVBMC-20-10 and 20-20 (metals 11 %, objects 6 %, CRDS 0.5 %, 5 000 € per object,
 * 19 % + social levies on the gain, 5 % abatement per year held beyond the 2nd).
 */
import { describe, it, expect } from 'vitest';
import {
    fullYearsHeld, hasAcquisitionProof, preciousGoodsCategoryOf, simulatePreciousPosition, simulatePreciousSale,
} from '../../../../src/services/fiscal/preciousGoodsTax';
import { getFiscalRulesOrThrow } from '../../../../src/services/fiscal/taxRules';

describe('fullYearsHeld', () => {
    it('counts an anniversary only once it is reached', () => {
        expect(fullYearsHeld('2020-03-15', '2025-03-14')).toBe(4);
        expect(fullYearsHeld('2020-03-15', '2025-03-15')).toBe(5);
        expect(fullYearsHeld('2025-06-01', '2025-01-01')).toBe(0);
    });
});

describe('preciousGoodsCategoryOf', () => {
    it('sorts coins and bars, jewellery and objects, and other movables', () => {
        const metal = { kind: 'precious_metal' as const, metal: 'gold' as const, fineness: 900, fineWeightGrams: 5.806 };
        expect(preciousGoodsCategoryOf({ ...metal, form: 'coin' })).toBe('metal');
        expect(preciousGoodsCategoryOf({ ...metal, form: 'bar' })).toBe('metal');
        expect(preciousGoodsCategoryOf({ ...metal, form: 'jewellery' })).toBe('object');
        expect(preciousGoodsCategoryOf({ kind: 'collectible', category: 'watch' })).toBe('object');
        expect(preciousGoodsCategoryOf({ kind: 'collectible', category: 'gemstone' })).toBe('object');
        expect(preciousGoodsCategoryOf({ kind: 'collectible', category: 'art' })).toBe('object');
        expect(preciousGoodsCategoryOf({ kind: 'collectible', category: 'wine' })).toBe('movable');
        expect(preciousGoodsCategoryOf({ kind: 'vehicle', make: 'Renault', depreciation: { firstYearPercent: 20, yearlyPercent: 15 } } as never)).toBeNull();
        expect(preciousGoodsCategoryOf(undefined)).toBeNull();
    });

    it('reads the invoice of a metal and the certificate of an object', () => {
        expect(hasAcquisitionProof({ kind: 'precious_metal', metal: 'gold', form: 'bar', fineness: 999.9, fineWeightGrams: 100, hasInvoice: true })).toBe(true);
        expect(hasAcquisitionProof({ kind: 'collectible', category: 'art', hasCertificate: false })).toBe(false);
    });
});

describe('simulatePreciousSale', () => {
    it('taxes gold coins at 11.5 % of the price without proof, whatever the gain', () => {
        const sale = simulatePreciousSale({ category: 'metal', salePrice: 10_000, acquisitionPrice: 4_000, acquisitionDate: '2015-01-10', saleDate: '2025-06-01', hasProof: false });
        expect(sale.flat).toEqual({ rate: 0.11, crdsRate: 0.005, tax: 1_150 });
        expect(sale.gains).toMatchObject({ available: false, reason: 'no_proof' });
        expect(sale).toMatchObject({ best: 'flat', tax: 1_150, netProceeds: 8_850, form: '2091', exempt: false });
    });

    it('a small metal sale is still taxed: no 5 000 € exemption for metals', () => {
        const sale = simulatePreciousSale({ category: 'metal', salePrice: 800, saleDate: '2025-06-01', hasProof: false });
        expect(sale).toMatchObject({ exempt: false, best: 'flat', tax: 92 });
    });

    it('with an invoice, picks the gains regime when the abatement makes it cheaper', () => {
        // Held 15 full years: abatement (15 - 2) x 5 % = 65 %; taxable 6 000 x 0.35 = 2 100
        const sale = simulatePreciousSale({ category: 'metal', salePrice: 10_000, acquisitionPrice: 4_000, acquisitionDate: '2010-01-10', saleDate: '2025-06-01', hasProof: true });
        const social = getFiscalRulesOrThrow('2025').preciousGoods.gainsSocialRate;
        expect(sale.gains).toMatchObject({ available: true, gain: 6_000, yearsHeld: 15, abatementRate: 0.65, taxableGain: 2_100, incomeTax: 399 });
        expect(sale.gains.socialTax).toBeCloseTo(2_100 * social, 2);
        expect(sale.best).toBe('gains');
        expect(sale.form).toBe('2092');
        expect(sale.tax).toBeLessThan(1_150);
    });

    it('keeps the flat tax when the gain is large and recent', () => {
        const sale = simulatePreciousSale({ category: 'metal', salePrice: 10_000, acquisitionPrice: 2_000, acquisitionDate: '2023-01-10', saleDate: '2025-06-01', hasProof: true });
        expect(sale.gains.abatementRate).toBe(0);
        expect(sale.best).toBe('flat');
    });

    it('owes nothing under the gains regime after 22 full years, or on a loss', () => {
        const old = simulatePreciousSale({ category: 'metal', salePrice: 10_000, acquisitionPrice: 1_000, acquisitionDate: '2003-01-01', saleDate: '2025-06-01', hasProof: true });
        expect(old.gains).toMatchObject({ yearsHeld: 22, abatementRate: 1, tax: 0 });
        expect(old).toMatchObject({ best: 'gains', tax: 0, form: null, netProceeds: 10_000 });
        const loss = simulatePreciousSale({ category: 'metal', salePrice: 3_000, acquisitionPrice: 5_000, acquisitionDate: '2024-01-01', saleDate: '2025-06-01', hasProof: true });
        expect(loss).toMatchObject({ best: 'gains', tax: 0 });
    });

    it('exempts an object sold for 5 000 € or less, and taxes one above at 6.5 %', () => {
        expect(simulatePreciousSale({ category: 'object', salePrice: 5_000, saleDate: '2025-06-01', hasProof: false }))
            .toMatchObject({ exempt: true, best: 'exempt', tax: 0, form: null });
        expect(simulatePreciousSale({ category: 'object', salePrice: 12_000, saleDate: '2025-06-01', hasProof: false }))
            .toMatchObject({ exempt: false, best: 'flat', tax: 780, flat: { rate: 0.06 } });
    });

    it('a movable has no flat tax: gains regime above 5 000 €, unknown without the price paid', () => {
        const wine = simulatePreciousSale({ category: 'movable', salePrice: 9_000, acquisitionPrice: 5_000, acquisitionDate: '2020-01-01', saleDate: '2025-06-01', hasProof: false });
        expect(wine.flat).toBeNull();
        expect(wine.gains).toMatchObject({ available: true, gain: 4_000, yearsHeld: 5, abatementRate: 0.15 });
        expect(wine).toMatchObject({ best: 'gains', form: '2092' });
        const unknown = simulatePreciousSale({ category: 'movable', salePrice: 9_000, saleDate: '2025-06-01', hasProof: false });
        expect(unknown.gains).toMatchObject({ available: false, reason: 'no_acquisition' });
        expect(unknown.tax).toBe(0);
    });

    it('takes the rates of the year of the sale', () => {
        const sale2024 = simulatePreciousSale({ category: 'metal', salePrice: 10_000, acquisitionPrice: 4_000, acquisitionDate: '2015-01-10', saleDate: '2024-06-01', hasProof: true });
        expect(sale2024.fiscalYear).toBe('2024');
        expect(sale2024.gains.socialRate).toBe(0.172);
    });
});

describe('simulatePreciousPosition', () => {
    it('applies the exemption object by object: three watches of 4 000 € each are exempt', () => {
        const watches = simulatePreciousPosition({ category: 'object', quantity: 3, value: 12_000, saleDate: '2025-06-01', hasProof: false });
        expect(watches).toMatchObject({ exempt: true, best: 'exempt', tax: 0, salePrice: 12_000 });
    });

    it('scales the tax of ten coins to the position', () => {
        const coins = simulatePreciousPosition({ category: 'metal', quantity: 10, value: 5_000, costBasis: 2_800, acquisitionDate: '2020-03-01', saleDate: '2025-06-01', hasProof: false });
        expect(coins).toMatchObject({ salePrice: 5_000, tax: 575, netProceeds: 4_425, flat: { tax: 575 } });
        expect(coins.gains.gain).toBe(2_200);
    });
});
