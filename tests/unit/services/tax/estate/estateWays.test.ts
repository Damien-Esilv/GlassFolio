/**
 * The directory of what the law allows (Epic E60 — TGLA-437): how much effort each solution takes, what it means giving
 * up, and where the rule is written.
 */
import { describe, expect, it } from 'vitest';
import type { EstateWay } from '../../../../../src/services/tax/estate/estate';
import { compareSavings } from '../../../../../src/services/tax/estate/estateSavings';
import { getJurisdiction, JURISDICTION_IDS } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile } from './estateFiles';

const waysOf = (country: 'FR' | 'UK', day = DAY): readonly EstateWay[] => getJurisdiction(country).estate.ways(day);
const way = (country: 'FR' | 'UK', id: string, day?: string): EstateWay | undefined => waysOf(country, day).find(one => one.id === id);

describe('the directory of solutions', () => {
    it.each(JURISDICTION_IDS)('has something at every level of effort, each with its law and an official page (%s)', country => {
        const ways = waysOf(country);
        expect(new Set(ways.map(({ effort }) => effort))).toEqual(new Set(['alone', 'professional', 'structure']));
        expect(new Set(ways.map(({ giving }) => giving))).toEqual(new Set(['nothing', 'keep_use', 'for_good']));
        expect(ways.filter(({ legalRef, officialUrl }) => legalRef === '' || !officialUrl.startsWith('https://'))).toEqual([]);
    });

    it.each(JURISDICTION_IDS)('starts with what anyone can do alone, and ends with structures (%s)', country => {
        const order = ['alone', 'professional', 'structure'];
        const levels = waysOf(country).map(({ effort }) => order.indexOf(effort));
        expect(levels).toEqual([...levels].sort((one, other) => one - other));
    });

    it('says what a company for properties takes: a structure, but the use is kept', () => {
        expect(way('FR', 'company')).toMatchObject({ effort: 'structure', giving: 'keep_use', params: { child: 100_000, years: 15, homeRate: 0.2 } });
        expect(way('UK', 'familyCompany')).toMatchObject({ effort: 'structure', giving: 'keep_use' });
    });

    it('announces a measure before it begins, with its law, and forgets it once it is over', () => {
        const found = way('FR', 'reducedGift', '2026-12-31');
        expect(found).toMatchObject({ params: { rate: 0.06, limit: 150_000, perReceiver: 300_000, familyCash: 70_000, charityRate: 0.05, charityShareRate: 0.011 } });
        expect(found?.period).toEqual({ start: '2027-01-01', end: '2027-12-31' });
        expect(found?.legalRef).toContain('Loi n° 2026-1330');
        expect(way('FR', 'reducedGift', '2027-06-15')).toBeDefined();
        expect(way('FR', 'reducedGift', '2028-01-01')).toBeUndefined();
    });

    it.each(JURISDICTION_IDS)('knows which choices are left once the death has happened (%s)', country => {
        const left = waysOf(country).filter(({ afterDeath }) => afterDeath).map(({ id }) => id);
        expect(left).toEqual(country === 'FR' ? ['spouseShare', 'inventory', 'forest', 'giveUp', 'payLater', 'business'] : ['downsizing', 'lossRelief', 'variation']);
    });

    it('describes everything that can be worked out', () => {
        for (const country of JURISDICTION_IDS) {
            const file = estateFile({ jurisdiction: country, people: [child('a')], assets: [asset('cash', 900_000), asset('flat', 600_000, { kind: 'property' })] });
            const found = compareSavings(getJurisdiction(country).estate, file, 'main', DAY);
            expect(found.length).toBeGreaterThan(2);
            expect(found).toEqual(found.map(saving => expect.objectContaining({ ...way(country, saving.id) })));
        }
    });
});
