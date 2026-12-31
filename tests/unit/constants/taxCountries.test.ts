import { describe, expect, it } from 'vitest';
import { TAX_COUNTRIES, TAX_COUNTRY_IDS, taxCountryOf } from '../../../src/constants/taxCountries';
import { getJurisdiction, JURISDICTION_IDS } from '../../../src/services/tax/jurisdictions';

describe('the tax country of the user', () => {
    it('is the one they chose, before the one of an earlier profile', () => {
        expect(taxCountryOf({ jurisdiction: 'UK', taxResidenceCountries: ['FR'] })).toBe('UK');
        expect(taxCountryOf({ taxResidenceCountries: ['FR'] })).toBe('FR');
    });

    it('is not known without a profile, nor for a country without rules', () => {
        expect(taxCountryOf(undefined)).toBeNull();
        expect(taxCountryOf({})).toBeNull();
        expect(taxCountryOf({ taxResidenceCountries: ['BE'] })).toBeNull();
        expect(taxCountryOf({ jurisdiction: 'toString' as 'FR' })).toBeNull();
    });
});

describe('what a tax country changes outside its taxes', () => {
    it('is said for every country that has rules', () => {
        expect(TAX_COUNTRY_IDS).toEqual(JURISDICTION_IDS);
    });

    it.each(JURISDICTION_IDS)('%s: matches its tax rules', id => {
        const rules = getJurisdiction(id);
        expect(rules.currency).toBe(TAX_COUNTRIES[id].currency);
        // Form 3916 lists the accounts held abroad
        expect(rules.forms.some(form => form.id === '3916')).toBe(TAX_COUNTRIES[id].declaresForeignAccounts);
    });
});
