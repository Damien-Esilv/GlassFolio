/** The French property wealth tax, estimated from the properties and their loans (Epic E57 — TGLA-397). Brochure pratique 2026, pages 337 to 339. */
import { describe, expect, it } from 'vitest';
import { resolveRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import { frWealthTax } from '../../../../../src/services/tax/jurisdictions/fr/wealthTax';
import type { LeverProperty } from '../../../../../src/services/tax/engine/levers';

const entry = resolveRegistryEntry('FR', '2026')?.entry;
if (entry?.countryCode !== 'FR') throw new Error('No French rules');
const { params } = entry;
const property = (over: Partial<LeverProperty>): LeverProperty => ({ kind: 'secondary', value: 0, debt: 0, ...over });

describe('frWealthTax', () => {
    it('takes the allowance off the home, and the loans off the rest', () => {
        const result = frWealthTax([property({ kind: 'main_residence', value: 1_000_000, debt: 200_000 }), property({ kind: 'rental', value: 300_000, debt: 120_000 })], params);
        expect(result).toMatchObject({ gross: 1_000_000, debts: 320_000, net: 680_000, due: false, tax: 0 });
    });

    it('never counts a loan above what its property is taxed for', () => {
        expect(frWealthTax([property({ kind: 'main_residence', value: 200_000, debt: 190_000 }), property({ value: 100_000 })], params)).toMatchObject({ gross: 240_000, debts: 140_000, net: 100_000 });
    });

    it('starts at 800 000 € once the limit is passed, with the relief near it', () => {
        // 500 000 × 0,5 % + 50 000 × 0,7 % = 2 850, less 17 500 − 1,25 % × 1 350 000 = 625
        expect(frWealthTax([property({ value: 1_350_000 })], params)).toMatchObject({ net: 1_350_000, due: true, tax: 2_225 });
        // 2 500 + 8 890 + 4 300
        expect(frWealthTax([property({ value: 3_000_000 })], params).tax).toBe(15_690);
        expect(frWealthTax([property({ value: 1_300_000 })], params)).toMatchObject({ due: false, tax: 0 });
    });

    it('leaves out parts held in bare ownership: the other owner declares them', () => {
        expect(frWealthTax([property({ kind: 'scpi', value: 2_000_000, holding: 'bare_ownership' })], params)).toMatchObject({ net: 0, due: false });
        expect(frWealthTax([property({ kind: 'scpi', value: 2_000_000, holding: 'life_insurance' })], params).due).toBe(true);
    });
});
