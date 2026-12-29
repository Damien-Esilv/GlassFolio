/**
 * Vehicles (Epic E34, TGLA-280): no free public price list exists (L'Argus sells professional access only), so a
 * vehicle is estimated by a depreciation curve set per vehicle: by default it loses 20 % the first year, then
 * 15 % of what is left each year. A value entered by hand replaces the curve from its date: the curve then goes
 * on from that value, at the vehicle's age.
 */
import type { DepreciationCurve, Instrument, VehicleDetails } from '../../types';
import { localDay } from './valuationHistory';
import { isValidYear } from './collectibles';

export const DEFAULT_DEPRECIATION: DepreciationCurve = { firstYearPercent: 20, yearlyPercent: 15 };

/** Highest loss a year accepted: a curve that falls to zero could not be continued from an entered value */
const MAX_PERCENT = 95;
const MAX_TEXT = 80;
const MAX_MILEAGE = 5_000_000;

export interface VehicleInput {
    make?: string;
    model?: string;
    year?: number;
    mileageKm?: number;
    firstYearPercent?: number;
    yearlyPercent?: number;
}

export type VehicleError = 'invalid_year' | 'invalid_mileage' | 'invalid_depreciation';

const validPercent = (value: number | undefined): boolean => value === undefined || (Number.isFinite(value) && value >= 0 && value <= MAX_PERCENT);
const cleanText = (text: string | undefined): string | undefined => {
    const value = text?.trim().slice(0, MAX_TEXT);
    return value ? value : undefined;
};

export function buildVehicleDetails(input: VehicleInput): { ok: true; details: VehicleDetails } | { ok: false; error: VehicleError } {
    if (!isValidYear(input.year)) return { ok: false, error: 'invalid_year' };
    if (input.mileageKm !== undefined && !(Number.isFinite(input.mileageKm) && input.mileageKm >= 0 && input.mileageKm <= MAX_MILEAGE)) {
        return { ok: false, error: 'invalid_mileage' };
    }
    if (!validPercent(input.firstYearPercent) || !validPercent(input.yearlyPercent)) return { ok: false, error: 'invalid_depreciation' };
    const curve: DepreciationCurve = {
        firstYearPercent: input.firstYearPercent ?? DEFAULT_DEPRECIATION.firstYearPercent,
        yearlyPercent: input.yearlyPercent ?? DEFAULT_DEPRECIATION.yearlyPercent,
    };
    const isDefault = curve.firstYearPercent === DEFAULT_DEPRECIATION.firstYearPercent && curve.yearlyPercent === DEFAULT_DEPRECIATION.yearlyPercent;
    const make = cleanText(input.make);
    const model = cleanText(input.model);
    return {
        ok: true,
        details: {
            kind: 'vehicle',
            ...(make ? { make } : {}),
            ...(model ? { model } : {}),
            ...(input.year !== undefined ? { year: input.year } : {}),
            ...(input.mileageKm !== undefined ? { mileageKm: Math.round(input.mileageKm) } : {}),
            // Only a curve the user changed is stored: the default may be tuned later for everyone
            ...(isDefault ? {} : { depreciation: curve }),
        },
    };
}

/** The vehicle details of an instrument, or null when it has none. */
export function vehicleDetailsOf(instrument: Pick<Instrument, 'details'> | null | undefined): VehicleDetails | null {
    const details = instrument?.details;
    return details && details.kind === 'vehicle' ? details : null;
}

export const curveOf = (details: Pick<VehicleDetails, 'depreciation'> | null | undefined): DepreciationCurve =>
    details?.depreciation && validPercent(details.depreciation.firstYearPercent) && validPercent(details.depreciation.yearlyPercent)
        ? details.depreciation
        : DEFAULT_DEPRECIATION;

/**
 * Share of its value as new a vehicle keeps at an age in years: falls in a straight line during the first
 * year, then by the yearly share of what is left.
 */
export function depreciationFactor(ageYears: number, curve: DepreciationCurve = DEFAULT_DEPRECIATION): number {
    const age = Math.max(0, ageYears);
    const firstYear = curve.firstYearPercent / 100;
    if (age <= 1) return 1 - firstYear * age;
    return (1 - firstYear) * Math.pow(1 - curve.yearlyPercent / 100, age - 1);
}

/**
 * The day the vehicle's age counts from: the purchase day, or the 1st of January of its first registration
 * when that came in an earlier year (a used vehicle is already older when bought).
 */
export function ageStart(purchaseDay: string, year: number | undefined): string {
    if (year !== undefined && year < Number(purchaseDay.slice(0, 4))) return `${year}-01-01`;
    return purchaseDay;
}

/**
 * Age in years from one day to another, by the calendar: whole years, then the days into the next year over
 * that year's length (a vehicle bought on 5 December is one year old on the next 5 December).
 */
export function ageInYears(startDay: string, day: string): number {
    const [sy, sm, sd] = startDay.split('-').map(Number);
    const [y, m, d] = day.split('-').map(Number);
    let years = y - sy;
    if (m < sm || (m === sm && d < sd)) years -= 1;
    // Counted in UTC days, so a change of daylight saving time does not shift it; a 29 February start has
    // its anniversary on 1 March in other years
    const anniversary = (offset: number): number => Date.UTC(sy + offset, sm - 1, sd);
    const from = anniversary(years);
    const to = anniversary(years + 1);
    return years + (to > from ? (Date.UTC(y, m - 1, d) - from) / (to - from) : 0);
}

/**
 * The estimated value of one vehicle on a day, from a known value (the purchase price, or a value entered by
 * hand) on its own day: the curve's share at the vehicle's age then, compared with the share at the anchor's day.
 */
export function estimateVehicleValue(input: {
    anchorValue: number;
    anchorDay: string;
    /** The day the vehicle's age counts from (see ageStart) */
    startDay: string;
    curve?: DepreciationCurve;
    on?: string;
}): number {
    const ageAt = (day: string): number => ageInYears(input.startDay, day);
    const curve = input.curve ?? DEFAULT_DEPRECIATION;
    const atAnchor = depreciationFactor(ageAt(input.anchorDay), curve);
    const on = input.on ?? localDay();
    // Never before the anchor: a value is not raised back to an earlier, higher one
    const atDay = depreciationFactor(Math.max(ageAt(on), ageAt(input.anchorDay)), curve);
    if (atAnchor <= 0) return 0;
    return Math.round(input.anchorValue * (atDay / atAnchor) * 100) / 100;
}
