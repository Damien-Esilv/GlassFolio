/**
 * Unlisted holdings (Epic E34, TGLA-281): start-up shares, private equity funds (FCPR, FCPI, FIP) and
 * crowdfunding. Valued by dated values (the last funding round's price per share, a fund's published NAV, or an
 * estimate). A crowdfunding loan is bought by the euro lent: quantity = amount, unit price = 1, so a capital
 * repayment is a sale at 1 and a default is a value below 1. Distributions and interest are entered as
 * distributions on the asset (E35 path) and count in the realized result.
 */
import type { Instrument, PrivateEquityDetails, PrivateValuationBasis, PrivateVehicle } from '../../types';
import { toDay } from './valuationHistory';

export const PRIVATE_VEHICLES: readonly PrivateVehicle[] = [
    'startup', 'fcpr', 'fcpi', 'fip', 'crowdfunding_equity', 'crowdfunding_real_estate', 'crowdfunding_loan', 'other',
];
export const PRIVATE_VALUATION_BASES: readonly PrivateValuationBasis[] = ['last_round', 'nav', 'estimate'];

/** Holdings bought by the amount lent: a loan, or property crowdfunding paid back with interest. */
const LENT: ReadonlySet<PrivateVehicle> = new Set<PrivateVehicle>(['crowdfunding_loan', 'crowdfunding_real_estate']);
/** Funds publish a net asset value; shares take the last round's price. */
const FUNDS: ReadonlySet<PrivateVehicle> = new Set<PrivateVehicle>(['fcpr', 'fcpi', 'fip']);

export const isLentAmount = (vehicle: PrivateVehicle | undefined): boolean => Boolean(vehicle && LENT.has(vehicle));

/** The usual basis of a vehicle's values. */
export const defaultValuationBasis = (vehicle: PrivateVehicle): PrivateValuationBasis =>
    FUNDS.has(vehicle) ? 'nav' : LENT.has(vehicle) ? 'estimate' : 'last_round';

export interface PrivateEquityInput {
    vehicle: PrivateVehicle;
    company?: string;
    platform?: string;
    valuationBasis?: PrivateValuationBasis;
    annualRatePercent?: number;
    maturityDate?: string;
}

export type PrivateEquityError = 'invalid_vehicle' | 'invalid_basis' | 'invalid_rate' | 'invalid_maturity';

const MAX_TEXT = 80;
const MAX_RATE = 100;
const cleanText = (text: string | undefined): string | undefined => {
    const value = text?.trim().slice(0, MAX_TEXT);
    return value ? value : undefined;
};

export function buildPrivateEquityDetails(input: PrivateEquityInput): { ok: true; details: PrivateEquityDetails } | { ok: false; error: PrivateEquityError } {
    if (!PRIVATE_VEHICLES.includes(input.vehicle)) return { ok: false, error: 'invalid_vehicle' };
    const basis = input.valuationBasis ?? defaultValuationBasis(input.vehicle);
    if (!PRIVATE_VALUATION_BASES.includes(basis)) return { ok: false, error: 'invalid_basis' };
    const lent = isLentAmount(input.vehicle);
    const rate = lent ? input.annualRatePercent : undefined;
    if (rate !== undefined && !(Number.isFinite(rate) && rate >= 0 && rate <= MAX_RATE)) return { ok: false, error: 'invalid_rate' };
    const maturity = lent && input.maturityDate?.trim() ? toDay(input.maturityDate.trim()) : undefined;
    if (maturity === null) return { ok: false, error: 'invalid_maturity' };
    const company = cleanText(input.company);
    const platform = cleanText(input.platform);
    return {
        ok: true,
        details: {
            kind: 'private_equity',
            vehicle: input.vehicle,
            ...(company ? { company } : {}),
            ...(platform ? { platform } : {}),
            ...(basis !== defaultValuationBasis(input.vehicle) ? { valuationBasis: basis } : {}),
            ...(rate !== undefined ? { annualRatePercent: rate } : {}),
            ...(maturity ? { maturityDate: maturity } : {}),
        },
    };
}

/** The unlisted details of an instrument, or null when it has none. */
export function privateEquityDetailsOf(instrument: Pick<Instrument, 'details'> | null | undefined): PrivateEquityDetails | null {
    const details = instrument?.details;
    if (!details || details.kind !== 'private_equity' || !PRIVATE_VEHICLES.includes(details.vehicle)) return null;
    return details;
}

/** The basis of a holding's values: the one chosen, else the usual one of its vehicle. */
export const valuationBasisOf = (details: PrivateEquityDetails): PrivateValuationBasis =>
    details.valuationBasis ?? defaultValuationBasis(details.vehicle);
