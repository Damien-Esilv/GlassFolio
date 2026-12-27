/**
 * Properties (Epic E34, TGLA-278): the facts of a property and what its purchase records. One unit is the
 * whole property and the purchase's quantity is the share held, so a flat owned at 50 % counts for half its
 * value, and the full acquisition cost (price, notary fees, works) counts for the same share.
 * SCPI parts are bought by the unit, like a fund.
 */
import type { DwellingType, Instrument, PropertyLetting, PropertyType, RealEstateDetails } from '../../types';

export const PROPERTY_TYPES: readonly PropertyType[] = ['main_residence', 'rental', 'secondary', 'land', 'parking', 'scpi'];

export const DWELLING_TYPES: readonly DwellingType[] = ['apartment', 'house'];

export const PROPERTY_LETTINGS: readonly PropertyLetting[] = ['unfurnished', 'furnished', 'tourist'];

/** Kinds of property that are a dwelling: a flat or a house, with a local price per m² and a price index. */
export const isDwelling = (propertyType: PropertyType): boolean =>
    propertyType === 'main_residence' || propertyType === 'rental' || propertyType === 'secondary';

/** What the form holds; amounts are for the whole property. */
export interface RealEstateInput {
    propertyType: PropertyType;
    dwelling?: DwellingType;
    letting?: PropertyLetting;
    commune?: string;
    postalCode?: string;
    inseeCode?: string;
    surfaceM2?: number;
    notaryFees?: number;
    worksCost?: number;
}

export type RealEstateError = 'invalid_property_type' | 'invalid_dwelling' | 'invalid_letting' | 'invalid_surface' | 'invalid_amount' | 'invalid_postal_code' | 'invalid_insee_code';

const MAX_COMMUNE = 80;
/** French postal code: five digits */
const POSTAL_CODE = /^\d{5}$/;
/** Insee code of a commune: five characters, 2A or 2B for Corsica */
const INSEE_CODE = /^(\d{5}|2[AB]\d{3})$/;

const positiveOrAbsent = (value: number | undefined): boolean => value === undefined || (Number.isFinite(value) && value >= 0);

/** Checks and cleans what the form holds; the details to store, or the first problem found. */
export function buildRealEstateDetails(input: RealEstateInput): { ok: true; details: RealEstateDetails } | { ok: false; error: RealEstateError } {
    if (!PROPERTY_TYPES.includes(input.propertyType)) return { ok: false, error: 'invalid_property_type' };
    if (input.dwelling !== undefined && !DWELLING_TYPES.includes(input.dwelling)) return { ok: false, error: 'invalid_dwelling' };
    if (input.letting !== undefined && !PROPERTY_LETTINGS.includes(input.letting)) return { ok: false, error: 'invalid_letting' };
    if (input.surfaceM2 !== undefined && !(Number.isFinite(input.surfaceM2) && input.surfaceM2 > 0)) return { ok: false, error: 'invalid_surface' };
    if (!positiveOrAbsent(input.notaryFees) || !positiveOrAbsent(input.worksCost)) return { ok: false, error: 'invalid_amount' };
    const postalCode = input.postalCode?.trim();
    if (postalCode && !POSTAL_CODE.test(postalCode)) return { ok: false, error: 'invalid_postal_code' };
    const inseeCode = input.inseeCode?.trim().toUpperCase();
    if (inseeCode && !INSEE_CODE.test(inseeCode)) return { ok: false, error: 'invalid_insee_code' };
    const commune = input.commune?.trim().slice(0, MAX_COMMUNE);
    const scpi = input.propertyType === 'scpi';
    return {
        ok: true,
        details: {
            kind: 'real_estate',
            propertyType: input.propertyType,
            ...(isDwelling(input.propertyType) && input.dwelling ? { dwelling: input.dwelling } : {}),
            ...(input.propertyType === 'rental' && input.letting ? { letting: input.letting } : {}),
            // A part of SCPI has no address, area, notary or works of its own
            ...(!scpi && commune ? { commune } : {}),
            ...(!scpi && postalCode ? { postalCode } : {}),
            ...(!scpi && inseeCode ? { inseeCode } : {}),
            ...(!scpi && input.surfaceM2 !== undefined ? { surfaceM2: input.surfaceM2 } : {}),
            ...(!scpi && input.notaryFees ? { notaryFees: input.notaryFees } : {}),
            ...(!scpi && input.worksCost ? { worksCost: input.worksCost } : {}),
        },
    };
}

/** The property details of an instrument, or null when it has none. */
export function realEstateDetailsOf(instrument: Pick<Instrument, 'details'> | null | undefined): RealEstateDetails | null {
    const details = instrument?.details;
    if (!details || details.kind !== 'real_estate' || !PROPERTY_TYPES.includes(details.propertyType)) return null;
    return details;
}

/** True when the property is bought by a share of the whole (not SCPI parts). */
export const isSharedProperty = (details: Pick<RealEstateDetails, 'propertyType'> | null | undefined): boolean =>
    Boolean(details && details.propertyType !== 'scpi');

/**
 * The purchase a property records. For a share of a property: quantity = share, unit price = price of the
 * whole property, fees = notary fees and works for that share. For SCPI: the parts bought, their unit price and
 * the fees as entered.
 */
export function propertyPurchase(input: {
    details: Pick<RealEstateDetails, 'propertyType' | 'notaryFees' | 'worksCost'>;
    /** Price of the whole property (or of one SCPI part) */
    price: number;
    /** Share held in percent (1 to 100); ignored for SCPI */
    sharePercent?: number;
    /** Number of SCPI parts; ignored for a property */
    parts?: number;
    /** Other fees (SCPI subscription fees not included in the part price) */
    fees?: number;
}): { quantity: number; unitPrice: number; fees: number } {
    if (!isSharedProperty(input.details)) {
        return { quantity: input.parts ?? 0, unitPrice: input.price, fees: input.fees ?? 0 };
    }
    const share = (input.sharePercent ?? 100) / 100;
    const wholeCosts = (input.details.notaryFees ?? 0) + (input.details.worksCost ?? 0) + (input.fees ?? 0);
    return { quantity: share, unitPrice: input.price, fees: roundCents(wholeCosts * share) };
}

const roundCents = (value: number): number => Math.round(value * 100) / 100;

/** A share in percent is valid from just above 0 up to 100. */
export const isValidShare = (sharePercent: number | undefined): boolean =>
    sharePercent !== undefined && Number.isFinite(sharePercent) && sharePercent > 0 && sharePercent <= 100;
