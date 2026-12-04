/**
 * What describes an asset beyond its market identifiers (Epic E34): the facts its value is worked out from.
 * One shape per asset class, told apart by `kind`; an instrument without details keeps the market or a
 * value entered by hand.
 */

/** Precious metals followed by a reference price (TGLA-277). */
export type PreciousMetal = 'gold' | 'silver' | 'platinum' | 'palladium';

/** Coin, bar, or jewellery (valued at its metal content only: a floor value). */
export type MetalForm = 'coin' | 'bar' | 'jewellery';

/** A precious metal held physically: one unit is one coin, one bar or one piece of jewellery. */
export interface PreciousMetalDetails {
    kind: 'precious_metal';
    metal: PreciousMetal;
    form: MetalForm;
    /** Product of the catalog (src/constants/metalCatalog.ts); absent for a free weight */
    productId?: string;
    /** Weight of one unit, in grams */
    grossWeightGrams?: number;
    /** Fineness in thousandths (900 for a Napoléon, 999.9 for a bar, 750 for 18-carat gold) */
    fineness: number;
    /** Fine metal in one unit, in grams: what the reference price applies to */
    fineWeightGrams: number;
    /** Premium over the metal value at resale, in percent (coins); never for jewellery */
    premiumPercent?: number;
    /** An invoice or certificate exists: it decides the tax regime at sale (TGLA-284) */
    hasInvoice?: boolean;
}

/** Kinds of property (TGLA-278); SCPI parts are bought by the unit, the others by a share of the whole. */
export type PropertyType = 'main_residence' | 'rental' | 'secondary' | 'land' | 'parking' | 'scpi';

/**
 * A property. One unit is the whole property: the purchase's quantity is the share held (0.5 for half), so the
 * position is worth value × share. For SCPI one unit is one part.
 */
export interface RealEstateDetails {
    kind: 'real_estate';
    propertyType: PropertyType;
    /** Commune name, as typed or as found by its Insee code */
    commune?: string;
    postalCode?: string;
    /** Insee code of the commune (5 characters, 2A/2B for Corsica): what the local price estimate needs (TGLA-279) */
    inseeCode?: string;
    /** Living area (or land area for a plot), in square metres */
    surfaceM2?: number;
    /** Notary fees paid for the whole property, in the asset's currency */
    notaryFees?: number;
    /** Works paid for the whole property, in the asset's currency */
    worksCost?: number;
}

/** Kinds of object held for its value (TGLA-280); a loose gemstone is one too (TGLA-294). */
export type CollectibleCategory = 'watch' | 'jewellery' | 'gemstone' | 'art' | 'wine' | 'collection' | 'other';

/** An object valued by dated estimates: a watch, a painting, a case of wine… */
export interface CollectibleDetails {
    kind: 'collectible';
    category: CollectibleCategory;
    brand?: string;
    model?: string;
    /** Year it was made, or the vintage of a wine */
    year?: number;
    /** An invoice or certificate exists: it decides the tax regime at sale (TGLA-284) */
    hasCertificate?: boolean;
}

/** How a vehicle loses value: a share the first year, then a share of what is left each year after. */
export interface DepreciationCurve {
    /** Percent lost during the first year (20 by default) */
    firstYearPercent: number;
    /** Percent of the remaining value lost each following year (15 by default) */
    yearlyPercent: number;
}

/** A car, a motorbike, a boat: estimated by its depreciation curve, or by a value entered by hand. */
export interface VehicleDetails {
    kind: 'vehicle';
    make?: string;
    model?: string;
    /** Year of first registration: the curve counts the vehicle's age from it */
    year?: number;
    mileageKm?: number;
    /** The curve of this vehicle; the default curve when absent */
    depreciation?: DepreciationCurve;
}

export type AssetDetails = PreciousMetalDetails | RealEstateDetails | CollectibleDetails | VehicleDetails;
