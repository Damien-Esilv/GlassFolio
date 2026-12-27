/**
 * Countries offered for an institution, by ISO code; the label is translated (no flag emoji, TGLA-344). "OTHER" is a
 * foreign country not in the list. The country decides whether an account abroad must be declared (form 3916 / 3916-bis).
 */
export const INSTITUTION_COUNTRIES = ['FR', 'DE', 'AT', 'BE', 'CY', 'CH', 'EE', 'ES', 'GB', 'IE', 'IT', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'SC', 'SG', 'US', 'OTHER'] as const;
export type InstitutionCountry = typeof INSTITUTION_COUNTRIES[number];

/** An institution's country as stored: a two-letter ISO code, or OTHER. */
export function isInstitutionCountry(value: string): boolean {
    return value === 'OTHER' || /^[A-Z]{2}$/.test(value);
}

/** Country a new institution starts with: the one where the user pays tax. */
export function homeCountryFor(jurisdiction: 'FR' | 'UK' | null | undefined): InstitutionCountry {
    return jurisdiction === 'UK' ? 'GB' : 'FR';
}
