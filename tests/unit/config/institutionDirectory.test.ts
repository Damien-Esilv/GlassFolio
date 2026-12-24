/** Banks and platforms the app can name (TGLA-392): the company that holds an account, never a guess between two. */
import { describe, expect, it } from 'vitest';
import { DIRECTORY_VERIFIED_AT, INSTITUTION_DIRECTORY, knownCompanyOf } from '../../../src/config/institutionDirectory';

describe('knownCompanyOf', () => {
    it('names the company behind a broker, whatever is written after its name', () => {
        expect(knownCompanyOf({ name: 'Degiro' }, 'securities')).toMatchObject({ legalName: 'flatexDEGIRO Bank Dutch Branch', address: 'Amstelplein 1, 1096 HA Amsterdam', country: 'NL' });
        expect(knownCompanyOf({ name: 'DEGIRO (perso)' }, 'cash')?.country).toBe('NL');
        expect(knownCompanyOf({ name: 'Degirolamo & Fils' }, 'cash')).toBeUndefined();
        expect(knownCompanyOf({ name: 'Ma banque' }, 'cash')).toBeUndefined();
    });

    it('does not choose between two companies', () => {
        // Chase is American, or British
        expect(knownCompanyOf({ name: 'Chase' }, 'cash')).toBeUndefined();
        expect(knownCompanyOf({ name: 'Chase', country: 'US' }, 'cash')).toMatchObject({ legalName: 'JPMorgan Chase Bank, National Association', address: '1111 Polaris Parkway, Columbus, Ohio 43240' });
        expect(knownCompanyOf({ name: 'Chase', country: 'GB' }, 'cash')?.legalName).toBe('J.P. Morgan Europe Limited');
        // N26 is German, with a branch in France
        expect(knownCompanyOf({ name: 'N26' }, 'cash')).toBeUndefined();
        expect(knownCompanyOf({ name: 'N26', country: 'DE' }, 'cash')?.address).toBe('Voltairestraße 8, 10179 Berlin');
    });

    it('leaves alone a country the user chose that the directory does not know for this name', () => {
        expect(knownCompanyOf({ name: 'Degiro', country: 'DE' }, 'securities')).toBeUndefined();
    });

    it('knows what a French branch does not hold: Revolut shares are in Lithuania, its crypto in Cyprus', () => {
        const revolut = { name: 'Revolut', country: 'FR' };
        expect(knownCompanyOf(revolut, 'cash')?.country).toBe('FR');
        expect(knownCompanyOf(revolut, 'securities')).toMatchObject({ legalName: 'Revolut Securities Europe UAB', country: 'LT' });
        expect(knownCompanyOf(revolut, 'digital_assets')).toMatchObject({ legalName: 'Revolut Digital Assets (Europe) Ltd', country: 'CY' });
        expect(knownCompanyOf({ name: 'Trade Republic', country: 'FR' }, 'securities')?.country).toBe('FR');
        expect(knownCompanyOf({ name: 'Trade Republic', country: 'FR' }, 'digital_assets')?.country).toBe('DE');
    });

    it('cites a source and a website for each company, and no name twice', () => {
        for (const { companies } of INSTITUTION_DIRECTORY) for (const company of companies) {
            expect(company.sourceUrl, company.legalName).toMatch(/^https:\/\//);
            expect(company.website, company.legalName).toMatch(/^https:\/\/[a-z0-9.-]+$/);
            expect(company.country).toMatch(/^[A-Z]{2}$/);
            expect(company.address.length).toBeGreaterThan(8);
        }
        const names = INSTITUTION_DIRECTORY.flatMap(({ names: known }) => known);
        expect(new Set(names).size).toBe(names.length);
        expect(names.every(name => name === name.toUpperCase())).toBe(true);
        expect(DIRECTORY_VERIFIED_AT).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
});
