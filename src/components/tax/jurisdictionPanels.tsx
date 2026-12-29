/**
 * Parts of the tax pages that exist for one jurisdiction only (Epic E55 — TGLA-364): its letting simulator and the
 * household reliefs read from the cash flow. Pages pick them from these maps and never test the country.
 */
import React from 'react';
import type { FiscalProfile } from '../../types/types.backend';
import type { JurisdictionId } from '../../services/tax/jurisdictions';
import { CashflowTaxCard } from './CashflowTaxCard';
import { FrRentalSimulator } from './rental/FrRentalSimulator';
import { UkRentalSimulator } from './rental/UkRentalSimulator';

interface PanelProps {
    taxYear: string;
    /** The jurisdiction's own profile (FR: income and shares; UK: income) */
    profile: object;
    /** The stored fiscal profile, for panels that read it as is */
    storedProfile: FiscalProfile;
    /** Earned income of the year after its deductions, as the report computed it (0 while unknown) */
    earnedTaxable: number;
    currency: string;
}

const numberOf = (profile: object, key: string): number => {
    const value = (profile as Record<string, unknown>)[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

export const RENTAL_SIMULATORS: Record<JurisdictionId, React.FC<PanelProps>> = {
    FR: ({ taxYear, profile, earnedTaxable }) => <FrRentalSimulator taxYear={taxYear} otherIncome={earnedTaxable} shares={numberOf(profile, 'fiscalShares') || 1} />,
    UK: ({ taxYear, storedProfile, earnedTaxable }) => <UkRentalSimulator taxYear={taxYear} otherIncome={earnedTaxable} nation={storedProfile.subdivisionId} />,
};

/** Reductions and credits found in the cash flow (donations, home help, childcare, retirement savings) */
export const HOUSEHOLD_PANELS: Partial<Record<JurisdictionId, React.FC<PanelProps>>> = {
    FR: ({ taxYear, storedProfile, currency }) => <CashflowTaxCard year={taxYear} profile={storedProfile} currency={currency} />,
};
