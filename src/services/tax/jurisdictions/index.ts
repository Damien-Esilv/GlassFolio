/**
 * Registered tax jurisdictions and the user's fiscal profile across them (Epic E55 — TGLA-352).
 *
 * `normalizeFiscalProfile` reads both the stored shape of this epic (`jurisdiction`, `subdivisionId`,
 * `byJurisdiction`) and the earlier flat French one (`taxResidenceCountries`, `department`, `fiscalShares`…), so an
 * existing profile needs no migration step. `toStoredFiscalProfile` writes the new shape and keeps the flat French
 * fields in step for the pages that still read them.
 */
import type { FiscalProfile, FrTaxProfile, UkTaxProfile } from '../../../types';
import { FR_PROFILE_DEFAULTS, FrTaxProfileSchema, frenchJurisdiction } from './fr/module';
import { getTaxZoneForDepartment } from './fr/subdivisions';
import { UK_PROFILE_DEFAULTS, UkTaxProfileSchema, ukJurisdiction } from './uk/module';
import type { JurisdictionId, TaxJurisdictionModule } from './types';

export type { JurisdictionId, TaxJurisdictionModule } from './types';

export interface JurisdictionProfiles {
    FR: FrTaxProfile;
    UK: UkTaxProfile;
}

const MODULES: { [K in JurisdictionId]: TaxJurisdictionModule<JurisdictionProfiles[K]> } = {
    FR: frenchJurisdiction,
    UK: ukJurisdiction,
};

export const JURISDICTION_IDS: readonly JurisdictionId[] = ['FR', 'UK'];

export function isJurisdictionId(value: unknown): value is JurisdictionId {
    return typeof value === 'string' && (JURISDICTION_IDS as readonly string[]).includes(value);
}

export function getJurisdiction<K extends JurisdictionId>(id: K): TaxJurisdictionModule<JurisdictionProfiles[K]> {
    return MODULES[id];
}

/** Modules the user can pick: those that compute a report (`available`). */
export function listAvailableJurisdictions(): TaxJurisdictionModule<JurisdictionProfiles[JurisdictionId]>[] {
    return JURISDICTION_IDS.map(id => MODULES[id] as TaxJurisdictionModule<JurisdictionProfiles[JurisdictionId]>).filter(module => module.available);
}

export interface NormalizedFiscalProfile {
    jurisdiction: JurisdictionId | null;
    subdivisionId: string | null;
    byJurisdiction: JurisdictionProfiles;
}

/** A stored answer, or the default when it is missing or no longer valid. */
function pickValid<T extends object>(schema: { safeParse(value: unknown): { success: boolean; data?: unknown } }, defaults: T, candidate: Partial<T>): T {
    const merged = { ...defaults, ...Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined)) };
    const parsed = schema.safeParse(merged);
    if (parsed.success) return parsed.data as T;
    // Keep the valid answers one by one rather than dropping the whole profile
    const kept: Record<string, unknown> = { ...(defaults as Record<string, unknown>) };
    for (const [key, value] of Object.entries(candidate)) {
        if (value === undefined) continue;
        if (schema.safeParse({ ...defaults, [key]: value }).success) kept[key] = value;
    }
    return kept as T;
}

export function normalizeFiscalProfile(profile: FiscalProfile | undefined): NormalizedFiscalProfile {
    const stored = profile ?? {};
    const legacyCountry = stored.taxResidenceCountries?.[0];
    const jurisdiction = isJurisdictionId(stored.jurisdiction) ? stored.jurisdiction : isJurisdictionId(legacyCountry) ? legacyCountry : null;
    const legacyFr: Partial<FrTaxProfile> = {
        familyStatus: stored.familyStatus,
        fiscalShares: stored.fiscalShares,
        otherTaxableIncome: stored.otherTaxableIncome,
        hasOpted2OP: stored.hasOpted2OP,
        lossCarryforwards: stored.lossCarryforwards,
        lossCarryforwardsAsOf: stored.lossCarryforwardsAsOf,
    };
    const subdivisionId = stored.subdivisionId ?? (jurisdiction === 'FR' && stored.department ? stored.department : undefined);
    return {
        jurisdiction,
        subdivisionId: subdivisionId || null,
        byJurisdiction: {
            FR: pickValid(FrTaxProfileSchema, FR_PROFILE_DEFAULTS, { ...legacyFr, ...stored.byJurisdiction?.FR }),
            UK: pickValid(UkTaxProfileSchema, UK_PROFILE_DEFAULTS, { ...stored.byJurisdiction?.UK }),
        },
    };
}

/** The profile to store: the new fields, plus the flat French ones the current pages read. */
export function toStoredFiscalProfile(next: NormalizedFiscalProfile, previous: FiscalProfile | undefined): FiscalProfile {
    const fr = next.byJurisdiction.FR;
    const isFrance = next.jurisdiction === 'FR';
    const department = isFrance && next.subdivisionId ? next.subdivisionId : undefined;
    return {
        ...previous,
        jurisdiction: next.jurisdiction ?? undefined,
        subdivisionId: next.subdivisionId ?? undefined,
        byJurisdiction: { FR: fr, UK: next.byJurisdiction.UK },
        taxResidenceCountries: next.jurisdiction ? [next.jurisdiction] : [],
        familyStatus: fr.familyStatus,
        fiscalShares: fr.fiscalShares,
        otherTaxableIncome: fr.otherTaxableIncome,
        hasOpted2OP: fr.hasOpted2OP,
        lossCarryforwards: fr.lossCarryforwards,
        lossCarryforwardsAsOf: fr.lossCarryforwardsAsOf,
        department,
        taxZone: department ? getTaxZoneForDepartment(department) : undefined,
    };
}
