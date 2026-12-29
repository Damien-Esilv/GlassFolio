/**
 * UK income tax on investment income and CGT (TGLA-356), with the rates of the registry. Every expected figure is
 * worked out by hand in the comment above it.
 */
import { describe, expect, it } from 'vitest';
import { getRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import { computeCgt, computeUkIncomeTax, scheduleRateAt } from '../../../../../src/services/tax/jurisdictions/uk/taxBands';

const params = (year: string) => {
    const entry = getRegistryEntry('UK', year);
    if (!entry) throw new Error(`no UK entry for ${year}`);
    return entry.params;
};

describe('computeUkIncomeTax', () => {
    it('stacks savings and dividends on other income (2025–26)', () => {
        const result = computeUkIncomeTax({ otherIncome: 30000, miscIncome: 0, savings: 1500, dividends: 2000 }, params('2025-26'));
        // Allowance £12,570: other income taxable £17,430, total £20,930, all in the basic band.
        expect(result.taxableIncome).toBe(20930);
        expect(result.band).toBe('basic');
        // No starting rate (other income above £5,000); £1,000 PSA; £500 at 20 % = £100
        expect(result.startingRateUsed).toBe(0);
        expect(result.personalSavingsAllowanceUsed).toBe(1000);
        expect(result.savingsTax).toBe(100);
        // £500 dividend allowance; £1,500 at 8.75 % = £131.25
        expect(result.dividendTax).toBe(131.25);
        // £37,700 − £20,930 left for gains
        expect(result.remainingBasicBand).toBe(16770);
    });

    it('gives the starting rate for savings when other income is low', () => {
        const result = computeUkIncomeTax({ otherIncome: 14000, miscIncome: 0, savings: 6000, dividends: 0 }, params('2025-26'));
        // Other income taxable £1,430: starting band £5,000 − £1,430 = £3,570 at 0 %, then £1,000 PSA, £1,430 at 20 % = £286
        expect(result.startingRateUsed).toBe(3570);
        expect(result.savingsTax).toBe(286);
    });

    it('tapers the personal allowance above £100,000 and lowers the PSA', () => {
        const result = computeUkIncomeTax({ otherIncome: 110000, miscIncome: 0, savings: 0, dividends: 0 }, params('2025-26'));
        // £10,000 above the threshold: £5,000 less allowance
        expect(result.personalAllowance).toBe(7570);
        expect(result.band).toBe('higher');
        expect(result.personalSavingsAllowance).toBe(500);
        expect(result.remainingBasicBand).toBe(0);
    });

    it('taxes crypto rewards as other income on top of the salary', () => {
        const result = computeUkIncomeTax({ otherIncome: 50000, miscIncome: 1000, savings: 0, dividends: 0 }, params('2025-26'));
        // Taxable other income £37,430: £270 left in the basic band at 20 % (£54), £730 at 40 % (£292)
        expect(result.miscTax).toBe(346);
    });
});

describe('computeCgt', () => {
    it('uses the basic band left, then the higher rate (2025–26)', () => {
        const p = params('2025-26');
        const result = computeCgt({
            segments: [{ key: 'all', gains: 20000, basicRate: scheduleRateAt(p.capitalGains.basicRate, '2025-09-01'), higherRate: scheduleRateAt(p.capitalGains.higherRate, '2025-09-01') }],
            lossesInYear: 0,
            broughtForward: 0,
            annualExemptAmount: p.capitalGains.annualExemptAmount.value,
            remainingBasicBand: 16770,
        });
        // £20,000 − £3,000 = £17,000: £16,770 at 18 % (£3,018.60) and £230 at 24 % (£55.20)
        expect(result.taxableGains).toBe(17000);
        expect(result.tax).toBe(3073.8);
    });

    it('applies the rates of 30 October 2024 and sets the allowance against the later gains', () => {
        const p = params('2024-25');
        const rates = (day: string) => ({ basicRate: scheduleRateAt(p.capitalGains.basicRate, day), higherRate: scheduleRateAt(p.capitalGains.higherRate, day) });
        expect(rates('2024-10-29')).toEqual({ basicRate: 0.1, higherRate: 0.2 });
        expect(rates('2024-10-30')).toEqual({ basicRate: 0.18, higherRate: 0.24 });
        const input = {
            segments: [{ key: 'before', gains: 6000, ...rates('2024-06-01') }, { key: 'after', gains: 5000, ...rates('2024-11-15') }],
            lossesInYear: 0,
            broughtForward: 0,
            annualExemptAmount: p.capitalGains.annualExemptAmount.value,
            remainingBasicBand: 0,
        };
        const result = computeCgt(input);
        // Allowance against the gains at 24 %: £6,000 at 20 % (£1,200) + £2,000 at 24 % (£480)
        expect(result.tax).toBe(1680);
        // At the old rates all year: £8,000 at 20 % = £1,600, so the SA108 box 51 adjustment is £80 (HMRC's example)
        const old = computeCgt({ ...input, segments: input.segments.map(s => ({ ...s, ...rates('2024-06-01') })) });
        expect(result.tax - old.tax).toBe(80);
    });

    it('uses losses brought forward only down to the annual exempt amount', () => {
        const result = computeCgt({ segments: [{ key: 'all', gains: 10000, basicRate: 0.18, higherRate: 0.24 }], lossesInYear: 2000, broughtForward: 8000, annualExemptAmount: 3000, remainingBasicBand: 0 });
        // Net £8,000; £5,000 of the £8,000 brought forward brings it to the £3,000 allowance; £3,000 carried forward
        expect(result).toMatchObject({ netGains: 8000, broughtForwardUsed: 5000, annualExemptUsed: 3000, taxableGains: 0, tax: 0, carriedForward: 3000 });
    });

    it('carries forward the losses of the year that exceed the gains', () => {
        const result = computeCgt({ segments: [{ key: 'all', gains: 1000, basicRate: 0.18, higherRate: 0.24 }], lossesInYear: 4000, broughtForward: 500, annualExemptAmount: 3000, remainingBasicBand: 0 });
        expect(result).toMatchObject({ netGains: 0, broughtForwardUsed: 0, tax: 0, carriedForward: 3500 });
    });
});
