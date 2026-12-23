import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    JURISDICTION_IDS,
    getJurisdiction,
    listAvailableJurisdictions,
    normalizeFiscalProfile,
    toStoredFiscalProfile,
} from '../../../../../src/services/tax/jurisdictions';
import type { FiscalProfile } from '../../../../../src/types';

const en = JSON.parse(readFileSync(join(process.cwd(), 'locales/en/tax.json'), 'utf8')) as Record<string, unknown>;
const hasKey = (key: string): boolean => {
    const path = key.replace(/^tax:/, '').split('.');
    let node: unknown = en;
    for (const part of path) {
        if (typeof node !== 'object' || node === null || !(part in node)) return false;
        node = (node as Record<string, unknown>)[part];
    }
    return typeof node === 'string';
};

describe('jurisdiction modules (TGLA-352)', () => {
    it('registers and offers France and the United Kingdom', () => {
        expect(JURISDICTION_IDS).toEqual(['FR', 'UK']);
        expect(listAvailableJurisdictions().map(module => module.id)).toEqual(['FR', 'UK']);
        expect(getJurisdiction('UK').available).toBe(true);
        expect(getJurisdiction('FR').currency).toBe('EUR');
        expect(getJurisdiction('UK').currency).toBe('GBP');
    });

    it.each(JURISDICTION_IDS)('%s: every text key of the module exists in English', id => {
        const module = getJurisdiction(id);
        const keys = [
            module.labelKey,
            ...(module.subdivision ? [module.subdivision.labelKey, module.subdivision.infoKey] : []),
            ...module.subdivision?.options().flatMap(option => (option.labelKey ? [option.labelKey] : [])) ?? [],
            ...module.profile.fields.flatMap(field => [field.labelKey, field.infoKey, ...(field.kind === 'select' ? field.options.map(option => option.labelKey) : [])]),
            ...module.wrappers.map(wrapper => wrapper.labelKey),
            ...module.forms.map(form => form.titleKey),
            ...module.calendar(module.taxYear.containing('2025-06-01')).map(deadline => deadline.labelKey),
        ];
        const missing = keys.filter(key => !hasKey(key));
        expect(missing).toEqual([]);
    });

    it.each(JURISDICTION_IDS)('%s: forms link to official https pages and defaults pass the profile schema', id => {
        const module = getJurisdiction(id);
        for (const form of module.forms) expect(form.officialUrl).toMatch(/^https:\/\/www\.(impots\.gouv\.fr|service-public\.gouv\.fr|gov\.uk)\//);
        expect(module.profile.schema.safeParse(module.profile.defaults).success).toBe(true);
    });

    it('France: online deadline follows the department zone, all dates in the declaration year', () => {
        const fr = getJurisdiction('FR');
        const online = (department?: string) => fr.calendar('2025', department).find(deadline => deadline.id === 'online')?.date;
        expect(online('01')).toBe('2026-05-21');
        expect(online('33')).toBe('2026-05-28');
        expect(online('75')).toBe('2026-06-04');
        expect(fr.subdivision?.badgeKey?.('33')).toBe('tax:jurisdictions.frZones.zone_2');
        const dates = fr.calendar('2025', '75').map(deadline => deadline.date);
        expect([...dates].sort()).toEqual(dates);
    });

    it('United Kingdom: Self Assessment dates of 2024-25', () => {
        const dates = Object.fromEntries(getJurisdiction('UK').calendar('2024-25').map(deadline => [deadline.id, deadline.date]));
        expect(dates).toEqual({ year_end: '2025-04-05', register: '2025-10-05', paper: '2025-10-31', online: '2026-01-31', payment_on_account: '2026-07-31' });
        expect(getJurisdiction('UK').subdivision?.isSupported('scotland')).toBe(false);
        expect(getJurisdiction('UK').subdivision?.isSupported('england')).toBe(true);
    });

    it('offers the registry years up to the current one', () => {
        expect(getJurisdiction('FR').taxYear.supported('2026-12-21')).toEqual(['2024', '2025', '2026']);
        expect(getJurisdiction('FR').taxYear.supported('2028-02-01')).toEqual(['2024', '2025', '2026', '2027', '2028']);
        expect(getJurisdiction('UK').taxYear.supported('2026-12-21')).toEqual(['2024-25', '2025-26', '2026-27']);
    });
});

describe('fiscal profile across jurisdictions (TGLA-352)', () => {
    const legacy: FiscalProfile = {
        taxResidenceCountries: ['FR'],
        department: '33',
        taxZone: 'zone_2',
        familyStatus: 'married',
        fiscalShares: 2.5,
        otherTaxableIncome: 42000,
        hasOpted2OP: true,
        lossCarryforwards: { '2023': 1200 },
    };

    it('reads a profile saved before this epic without losing anything', () => {
        expect(normalizeFiscalProfile(legacy)).toEqual({
            jurisdiction: 'FR',
            subdivisionId: '33',
            byJurisdiction: {
                FR: { familyStatus: 'married', fiscalShares: 2.5, otherTaxableIncome: 42000, hasOpted2OP: true, lossCarryforwards: { '2023': 1200 } },
                UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 },
            },
        });
    });

    it('gives defaults to an empty profile and drops answers that are no longer valid one by one', () => {
        expect(normalizeFiscalProfile(undefined).jurisdiction).toBeNull();
        const broken = normalizeFiscalProfile({ ...legacy, fiscalShares: 1.3, otherTaxableIncome: -5 });
        expect(broken.byJurisdiction.FR).toEqual({ familyStatus: 'married', fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: true, lossCarryforwards: { '2023': 1200 } });
        expect(normalizeFiscalProfile({ taxResidenceCountries: ['BE'] }).jurisdiction).toBeNull();
    });

    it('stores the new shape, keeps the flat French fields in step and keeps what it does not manage', () => {
        const normalized = normalizeFiscalProfile(legacy);
        const moved = { ...normalized, subdivisionId: '75', byJurisdiction: { ...normalized.byJurisdiction, FR: { ...normalized.byJurisdiction.FR, fiscalShares: 3 } } };
        const stored = toStoredFiscalProfile(moved, legacy);
        expect(stored).toMatchObject({
            jurisdiction: 'FR', subdivisionId: '75', department: '75', taxZone: 'zone_3', fiscalShares: 3,
            taxResidenceCountries: ['FR'], lossCarryforwards: { '2023': 1200 },
        });
        expect(normalizeFiscalProfile(stored)).toEqual(moved);
    });

    it('switching country keeps the other country answers and clears the French department', () => {
        const normalized = normalizeFiscalProfile(legacy);
        const uk = toStoredFiscalProfile({ ...normalized, jurisdiction: 'UK', subdivisionId: 'wales' }, legacy);
        expect(uk).toMatchObject({ jurisdiction: 'UK', subdivisionId: 'wales', taxResidenceCountries: ['UK'], department: undefined, taxZone: undefined });
        expect(uk.byJurisdiction?.FR?.fiscalShares).toBe(2.5);
        const back = normalizeFiscalProfile({ ...uk, jurisdiction: 'FR', subdivisionId: undefined });
        expect(back.byJurisdiction.FR.fiscalShares).toBe(2.5);
    });
});

describe('no tax rate is written in a jurisdiction module (TGLA-351)', () => {
    const ROOT = join(process.cwd(), 'src/services/tax/jurisdictions');
    const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
    });

    it.each(files(ROOT).map(path => path.slice(ROOT.length + 1)))('%s reads its rates from the registry', file => {
        const code = readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
        // A rate written as a decimal (0.128) or a percentage (12.8 %) belongs in the registry, with its source
        expect(code.match(/(?<![\w.])0\.\d+/g) ?? []).toEqual([]);
        expect(code.match(/\d+(?:[.,]\d+)?\s?%/g) ?? []).toEqual([]);
    });
});
