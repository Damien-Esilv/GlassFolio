/**
 * Properties (Epic E34, TGLA-278): the facts of a property and what its purchase records. One unit is the
 * whole property and the purchase's quantity is the share held, so a flat owned at 50 % counts for half its
 * value, and the full acquisition cost (price, notary fees, works) counts for the same share.
 * SCPI parts are bought by the unit, like a fund.
 */
import type {
    DwellingType, Instrument, PropertyKind, PropertyLetting, PropertyNature, PropertyTenancy, PropertyType, PropertyUse, RealEstateDetails, ScpiFacts, ScpiHolding,
} from '../../types';
import { toDay } from './valuationHistory';

/** Offered in the form; `dwelling` only exists for properties saved without saying flat or house. */
export const PROPERTY_NATURES: readonly PropertyNature[] = ['apartment', 'house', 'land', 'parking', 'scpi'];

export const PROPERTY_USES: readonly PropertyUse[] = ['main_residence', 'secondary', 'long_let', 'short_let', 'vacant'];

/** The former single field: still accepted from an AI client or a backup. */
export const PROPERTY_TYPES: readonly PropertyType[] = ['main_residence', 'rental', 'secondary', 'land', 'parking', 'scpi'];

export const DWELLING_TYPES: readonly DwellingType[] = ['apartment', 'house'];

export const PROPERTY_LETTINGS: readonly PropertyLetting[] = ['unfurnished', 'furnished', 'tourist'];

export const SCPI_HOLDINGS: readonly ScpiHolding[] = ['direct', 'life_insurance', 'bare_ownership'];

/** A flat or a house: with a local price per m² and a price index. */
export const isDwelling = (nature: PropertyNature): boolean => nature === 'apartment' || nature === 'house' || nature === 'dwelling';

/** Flat or house, when it is known. */
export const dwellingOf = ({ nature }: Pick<RealEstateDetails, 'nature'>): DwellingType | undefined => (nature === 'apartment' || nature === 'house' ? nature : undefined);

/** The property brings rents. */
export const isLet = (details: Pick<RealEstateDetails, 'use'> | null | undefined): boolean => details?.use === 'long_let' || details?.use === 'short_let';

/** One word for what a property is and what it is used for: its use when it has one, else what it is. */
export function propertyKindOf(details: Pick<RealEstateDetails, 'nature' | 'use'>): PropertyKind {
    if (isLet(details)) return 'rental';
    if (details.use === 'main_residence' || details.use === 'secondary' || details.use === 'vacant') return details.use;
    return isDwelling(details.nature) ? 'dwelling' : details.nature as 'land' | 'parking' | 'scpi';
}

/** What the form holds; amounts are for the whole property. */
export interface RealEstateInput extends Partial<Omit<RealEstateDetails, 'kind'>> {
    /** Former words, used when `nature` is absent */
    propertyType?: PropertyType;
    dwelling?: DwellingType;
}

export type RealEstateError =
    | 'invalid_property_type' | 'invalid_use' | 'invalid_dwelling' | 'invalid_letting' | 'invalid_tenancy' | 'invalid_scpi'
    | 'invalid_surface' | 'invalid_amount' | 'invalid_postal_code' | 'invalid_insee_code';

const MAX_COMMUNE = 80;
const MAX_WORDS = 80;
/** French postal code: five digits */
const FRENCH_POSTAL_CODE = /^\d{5}$/;
/** British postcode: outward code, then a digit and two letters */
const BRITISH_POSTCODE = /^([A-Z]{1,2}\d[A-Z\d]?) ?(\d[A-Z]{2})$/;
/** Insee code of a commune: five characters, 2A or 2B for Corsica */
const INSEE_CODE = /^(\d{5}|2[AB]\d{3})$/;

const within = (value: number | undefined, low: number, high: number): boolean => value === undefined || (Number.isFinite(value) && value >= low && value <= high);
const positiveOrAbsent = (value: number | undefined): boolean => within(value, 0, Number.MAX_SAFE_INTEGER);
/** True for a French code: only these have public sales and a price index to look up. */
export const isFrenchPostalCode = (code: string | undefined): boolean => code !== undefined && FRENCH_POSTAL_CODE.test(code);

/** The code as it is usually written; null when it is neither French nor British. */
function cleanPostalCode(code: string): string | null {
    if (FRENCH_POSTAL_CODE.test(code)) return code;
    const british = BRITISH_POSTCODE.exec(code.toUpperCase());
    return british ? `${british[1]} ${british[2]}` : null;
}

const isDay = (value: string | undefined): boolean => value === undefined || toDay(value) === value;

/** Without the fields left empty; undefined when nothing is left. */
function filled<T extends object>(facts: T): T | undefined {
    const entries = Object.entries(facts).filter(([, value]) => value !== undefined && value !== '');
    return entries.length > 0 ? Object.fromEntries(entries) as T : undefined;
}

function checkTenancy(input: PropertyTenancy): PropertyTenancy | null {
    const bankLabel = input.bankLabel?.trim().slice(0, MAX_WORDS);
    const tenancy: PropertyTenancy = { ...input, bankLabel };
    if (![tenancy.monthlyRent, tenancy.monthlyCharges, tenancy.nightlyRate].every(positiveOrAbsent)) return null;
    if (!within(tenancy.dueDay, 1, 31) || (tenancy.dueDay !== undefined && !Number.isInteger(tenancy.dueDay))) return null;
    if (!within(tenancy.occupancyPercent, 0, 100)) return null;
    if (!isDay(tenancy.leaseStart || undefined) || !isDay(tenancy.leaseEnd || undefined)) return null;
    if (tenancy.leaseStart && tenancy.leaseEnd && tenancy.leaseEnd < tenancy.leaseStart) return null;
    return tenancy;
}

function checkScpi(input: ScpiFacts): ScpiFacts | null {
    const scpi: ScpiFacts = { ...input, managementCompany: input.managementCompany?.trim().slice(0, MAX_WORDS) };
    if (!positiveOrAbsent(scpi.subscriptionPrice) || !positiveOrAbsent(scpi.withdrawalPrice)) return null;
    if (!within(scpi.distributionRatePercent, 0, 100) || !within(scpi.foreignSharePercent, 0, 100) || !within(scpi.entitlementMonths, 0, 60)) return null;
    if (scpi.holding !== undefined && !SCPI_HOLDINGS.includes(scpi.holding)) return null;
    return scpi;
}

/** Nature and use behind the former single field; null for a word it never had. */
function fromPropertyType(propertyType: PropertyType | undefined, dwelling?: DwellingType, letting?: PropertyLetting): { nature: PropertyNature; use?: PropertyUse } | null {
    if (propertyType === undefined || !PROPERTY_TYPES.includes(propertyType)) return null;
    if (propertyType === 'land' || propertyType === 'parking' || propertyType === 'scpi') return { nature: propertyType };
    const nature = dwelling ?? 'dwelling';
    if (propertyType !== 'rental') return { nature, use: propertyType };
    return { nature, use: letting === 'tourist' ? 'short_let' : 'long_let' };
}

/** Checks and cleans what the form holds; the details to store, or the first problem found. */
export function buildRealEstateDetails(input: RealEstateInput): { ok: true; details: RealEstateDetails } | { ok: false; error: RealEstateError } {
    if (input.dwelling !== undefined && !DWELLING_TYPES.includes(input.dwelling)) return { ok: false, error: 'invalid_dwelling' };
    if (input.letting !== undefined && !PROPERTY_LETTINGS.includes(input.letting)) return { ok: false, error: 'invalid_letting' };
    const kind = input.nature === undefined ? fromPropertyType(input.propertyType, input.dwelling, input.letting) : { nature: input.nature, use: input.use };
    if (!kind || !(kind.nature === 'dwelling' || PROPERTY_NATURES.includes(kind.nature))) return { ok: false, error: 'invalid_property_type' };
    if (kind.use !== undefined && !PROPERTY_USES.includes(kind.use)) return { ok: false, error: 'invalid_use' };
    if (input.surfaceM2 !== undefined && !(Number.isFinite(input.surfaceM2) && input.surfaceM2 > 0)) return { ok: false, error: 'invalid_surface' };
    if (!positiveOrAbsent(input.notaryFees) || !positiveOrAbsent(input.worksCost)) return { ok: false, error: 'invalid_amount' };
    const postalCode = input.postalCode?.trim() ? cleanPostalCode(input.postalCode.trim()) : undefined;
    if (postalCode === null) return { ok: false, error: 'invalid_postal_code' };
    const inseeCode = input.inseeCode?.trim().toUpperCase();
    if (inseeCode && !INSEE_CODE.test(inseeCode)) return { ok: false, error: 'invalid_insee_code' };
    const commune = input.commune?.trim().slice(0, MAX_COMMUNE);
    const { nature } = kind;
    if (nature === 'scpi') {
        // A part of SCPI has no use, address, area, notary or works of its own
        const scpi = input.scpi ? checkScpi(input.scpi) : undefined;
        if (scpi === null) return { ok: false, error: 'invalid_scpi' };
        const facts = scpi && filled(scpi);
        return { ok: true, details: { kind: 'real_estate', nature, ...(facts ? { scpi: facts } : {}) } };
    }
    // By the night is a short let, whichever of the two fields says it
    const use = kind.use === 'long_let' && input.letting === 'tourist' ? 'short_let' : kind.use;
    const letting = use === 'short_let' ? 'tourist' : input.letting;
    const tenancy = isLet({ use }) && input.tenancy ? checkTenancy(input.tenancy) : undefined;
    if (tenancy === null) return { ok: false, error: 'invalid_tenancy' };
    const lease = tenancy && filled(tenancy);
    return {
        ok: true,
        details: {
            kind: 'real_estate',
            nature,
            ...(use ? { use } : {}),
            ...(isLet({ use }) && letting ? { letting } : {}),
            ...(lease ? { tenancy: lease } : {}),
            ...(commune ? { commune } : {}),
            ...(postalCode ? { postalCode } : {}),
            ...(inseeCode ? { inseeCode } : {}),
            ...(input.surfaceM2 !== undefined ? { surfaceM2: input.surfaceM2 } : {}),
            ...(input.notaryFees ? { notaryFees: input.notaryFees } : {}),
            ...(input.worksCost ? { worksCost: input.worksCost } : {}),
        },
    };
}

/**
 * The property details of an instrument, or null when it has none. Every reader goes through here: a property saved
 * with the former single field comes out with its nature and its use, and is stored that way at its next change.
 */
export function realEstateDetailsOf(instrument: Pick<Instrument, 'details'> | null | undefined): RealEstateDetails | null {
    const details = instrument?.details;
    if (!details || details.kind !== 'real_estate') return null;
    if (details.nature !== undefined) return details.nature === 'dwelling' || PROPERTY_NATURES.includes(details.nature) ? details : null;
    const { propertyType, dwelling, ...facts } = details as Omit<RealEstateDetails, 'nature'> & { propertyType?: PropertyType; dwelling?: DwellingType };
    const kind = fromPropertyType(propertyType, dwelling, facts.letting);
    return kind && { ...facts, ...kind };
}

/** True when the property is bought by a share of the whole (not SCPI parts). */
export const isSharedProperty = (details: Pick<RealEstateDetails, 'nature'> | null | undefined): boolean =>
    Boolean(details && details.nature !== 'scpi');

/**
 * The purchase a property records. For a share of a property: quantity = share, unit price = price of the
 * whole property, fees = notary fees and works for that share. For SCPI: the parts bought, their unit price and
 * the fees as entered.
 */
export function propertyPurchase(input: {
    details: Pick<RealEstateDetails, 'nature' | 'notaryFees' | 'worksCost'>;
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

/** Names that pay an income of these properties on a bank statement: their tenant, their SCPI management company. */
export const rentPayersOf = (instruments: ReadonlyArray<Pick<Instrument, 'details'>>): string[] => instruments.flatMap(instrument => {
    const details = realEstateDetailsOf(instrument);
    const payer = details?.nature === 'scpi' ? details.scpi?.managementCompany : details?.tenancy?.bankLabel;
    return payer?.trim() ? [payer.trim()] : [];
});
