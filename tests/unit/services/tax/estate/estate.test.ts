/** What a couple owns, and whose it is (Epic E60 — TGLA-433). */
import { describe, expect, it } from 'vitest';
import { wealthOf, type EstateFile } from '../../../../../src/services/tax/estate/estate';
import { asset, estateFile } from './estateFiles';

const couple = (over: Partial<EstateFile> = {}): EstateFile => estateFile({
    union: 'married', regime: 'community', partner: {},
    assets: [asset('flat', 300_000), asset('mine', 10_000, { owner: 'main' })],
    debts: [{ id: 'loan', label: '', amount: 50_000 }],
    contracts: [{ id: 'av', kind: 'life_insurance', label: '', value: 40_000, holder: 'partner' }],
    ...over,
});

describe('wealthOf', () => {
    it('adds up what is owned, what contracts hold and what is owed', () => {
        expect(wealthOf(couple())).toEqual({ assets: 310_000, contracts: 40_000, debts: 50_000, net: 300_000 });
    });

    it('gives each of a couple their part, as their marriage makes it', () => {
        const parts = (over: Partial<EstateFile>): number[] => (['main', 'partner'] as const).map(side => wealthOf(couple(over), side).net);
        // Half of the flat and of the loan each; the contract is in one name
        expect(parts({})).toEqual([135_000, 165_000]);
        expect(parts({ regime: 'separation' })).toEqual([260_000, 40_000]);
        expect(parts({ regime: 'universal' })).toEqual([130_000, 170_000]);
    });

    it('is all of someone alone', () => {
        expect(wealthOf(couple({ union: 'single', partner: undefined, regime: undefined }), 'main').net).toBe(300_000);
    });
});
