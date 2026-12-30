/**
 * What becomes of each kind of thing at a death (Epic E60 — TGLA-441): said for everything a file can hold, with the law
 * behind it and the figures of the registry.
 */
import { describe, expect, it } from 'vitest';
import type { EstateFile } from '../../../../../src/services/tax/estate/estate';
import { kindWeights } from '../../../../../src/services/tax/estate/estateKinds';
import { getJurisdiction, JURISDICTION_IDS } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile } from './estateFiles';

const specOf = (country: 'FR' | 'UK') => getJurisdiction(country).estate;

describe('what becomes of each kind of thing', () => {
    it.each(JURISDICTION_IDS)('is said for everything a file can hold, with its law and an official page (%s)', country => {
        const { kinds, assetKinds, contractKinds } = specOf(country);
        const rules = kinds(DAY);
        expect(Object.keys(rules).sort()).toEqual([...assetKinds, ...contractKinds].sort());
        expect(Object.values(rules).filter(({ legalRef, officialUrl }) => legalRef === '' || !officialUrl.startsWith('https://'))).toEqual([]);
    });

    it('takes its figures from the registry', () => {
        expect(specOf('FR').kinds(DAY)).toMatchObject({
            home: { params: { rate: 0.2 } }, movables: { params: { rate: 0.05 } }, business: { params: { rate: 0.75, months: 6, keptYears: 6 } },
            farmland: { params: { rate: 0.75, limit: 600_000, aboveRate: 0.5, leaseYears: 18, years: 5 } }, woodland: { params: { rate: 0.75, years: 30 } },
            life_insurance: { params: { free: 152_500, age: 70 } }, pension: { params: { free: 152_500, late: 30_500, age: 70 } },
        });
        expect(specOf('UK').kinds(DAY)).toMatchObject({
            home: { params: { band: 175_000 } }, tax_free: { params: { years: 3 } }, business: { params: { years: 2, cap: 2_500_000, aboveRate: 0.5 } },
            farmland: { params: { years: 2, landYears: 7, cap: 2_500_000 } }, market_shares: { params: { years: 2, rate: 0.5 } }, pension: { params: { date: '2027-04-06' } },
        });
    });

    it('says nothing of a relief in a year whose figures are not known', () => {
        const missing = (country: 'FR' | 'UK', day: string): string[] => {
            const { kinds, assetKinds } = specOf(country);
            return assetKinds.filter(kind => !kinds(day)[kind]);
        };
        expect(missing('FR', '2024-06-15')).toEqual(['business', 'farmland', 'woodland']);
        expect(missing('UK', '2025-06-15')).toEqual(['business', 'farmland']);
        expect(specOf('UK').kinds('2025-06-15')).toMatchObject({ market_shares: { params: { rate: 1 } } });
    });
});

describe('what each kind of thing adds to the tax', () => {
    const weights = (over: Partial<EstateFile>) => {
        const file = estateFile({ people: [child('a')], ...over });
        return kindWeights(specOf(file.jurisdiction), file, 'main', DAY);
    };
    // The funeral takes 1,500 off; an inventory without furniture
    const inherited = { assets: [asset('cash', 101_500), asset('flat', 200_000, { kind: 'property' }), asset('house', 100_000, { kind: 'property' }), asset('furniture', 0, { kind: 'movables' })] };

    it('is what the tax would be less without it, what weighs most first', () => {
        // 300,000 taxed: 58,194; 198,500 without the savings: 37,894; nothing above the allowance without the two flats
        expect(weights(inherited)).toEqual([{ kind: 'property', value: 300_000, tax: 58_194 }, { kind: 'savings', value: 101_500, tax: 20_300 }]);
    });

    it('goes with the loans on it, and with nothing else owed', () => {
        const debts = [{ id: 'loan', label: '', amount: 50_000, assetId: 'flat' }, { id: 'other', label: '', amount: 20_000 }];
        // 230,000 taxed: 44,194; 80,000 without the flats and their loan, under the allowance
        expect(weights({ ...inherited, debts })[0]).toEqual({ kind: 'property', value: 300_000, tax: 44_194 });
    });

    it('counts what contracts hold', () => {
        const contracts = [{ id: 'one', kind: 'life_insurance' as const, label: '', value: 202_500, beneficiaries: [{ personId: 'a', share: 1 }] }];
        expect(weights({ ...inherited, contracts }).find(({ kind }) => kind === 'life_insurance')).toEqual({ kind: 'life_insurance', value: 202_500, tax: 10_000 });
    });

    it('takes away the threshold a home brings with it', () => {
        // 200,000 above both thresholds; without the home, or without the savings, everything is under them
        const file = { jurisdiction: 'UK' as const, region: 'england', assets: [asset('house', 400_000, { kind: 'home' }), asset('cash', 300_000)] };
        expect(weights(file)).toEqual([{ kind: 'home', value: 400_000, tax: 80_000 }, { kind: 'savings', value: 300_000, tax: 80_000 }]);
    });

    it('covers both deaths of a couple', () => {
        const couple = { union: 'married' as const, regime: 'separation' as const, partner: { birthDate: '1960-01-01' }, jurisdiction: 'UK' as const, region: 'england', assets: [asset('cash', 850_000), asset('coins', 100_000, { kind: 'crypto' })] };
        // Two thresholds of 325,000: 300,000 taxed at 40%, or 200,000 without the coins
        expect(weights(couple)).toEqual([{ kind: 'savings', value: 850_000, tax: 120_000 }, { kind: 'crypto', value: 100_000, tax: 40_000 }]);
    });
});
