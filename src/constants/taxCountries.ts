import type { FiscalProfile, TaxJurisdictionId } from '../types/types.backend';

/**
 * What a tax country changes outside its taxes, for the pages that do not compute any: its rules are a module of their
 * own (services/tax/jurisdictions), ten times as heavy as such a page.
 */
interface TaxCountry {
    currency: 'EUR' | 'GBP';
    /** An account abroad is listed on a form of its own (3916 in France) */
    declaresForeignAccounts: boolean;
}

export const TAX_COUNTRIES: Readonly<Record<TaxJurisdictionId, TaxCountry>> = {
    FR: { currency: 'EUR', declaresForeignAccounts: true },
    UK: { currency: 'GBP', declaresForeignAccounts: false },
};
export const TAX_COUNTRY_IDS = Object.keys(TAX_COUNTRIES) as readonly TaxJurisdictionId[];

export const isTaxCountry = (value: unknown): value is TaxJurisdictionId => TAX_COUNTRY_IDS.some(id => id === value);

/** Where the user pays tax; null while they have not said. An earlier profile only has a list of countries. */
export function taxCountryOf(profile: FiscalProfile | undefined): TaxJurisdictionId | null {
    return [profile?.jurisdiction, profile?.taxResidenceCountries?.[0]].find(isTaxCountry) ?? null;
}
