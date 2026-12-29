/**
 * What describes an asset beyond its market identifiers (Epic E34): the facts its value is worked out from.
 * One shape per asset class, told apart by `kind`; an instrument without details keeps the market or a
 * value entered by hand.
 */

/** Precious metals followed by a reference price (TGLA-277). */
export type PreciousMetal = 'gold' | 'silver' | 'platinum' | 'palladium';

/** Coin, bar, or jewellery (valued at its metal content only: a floor value). */
export type MetalForm = 'coin' | 'bar' | 'jewellery';

/** Kinds of gemstone (TGLA-294); "other" takes a free name. */
export type GemstoneType = 'diamond' | 'ruby' | 'sapphire' | 'emerald' | 'pearl' | 'other';

/** Stones of one kind set on a piece of jewellery, or a loose stone. No free price list exists: values are entered. */
export interface Gemstone {
    type: GemstoneType;
    /** Name of an "other" stone (aquamarine, opal…) */
    name?: string;
    /** Number of identical stones */
    count: number;
    /** Weight of one stone, in carats */
    caratWeight?: number;
    /** Colour grade (D to Z for a diamond) or colour */
    color?: string;
    /** Clarity grade (IF, VVS1…) */
    clarity?: string;
    /** Laboratory of the certificate (GIA, HRD, IGI…) */
    lab?: string;
    certificateNumber?: string;
    /** Estimated value of all these stones, in the asset's currency; absent when not estimated yet */
    value?: number;
    /** Day of that estimate (YYYY-MM-DD) */
    valuedAt?: string;
}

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
    /** Stones set on a piece of jewellery (TGLA-294): their values add to the metal's */
    stones?: Gemstone[];
    /** Value of the making or the brand of a piece of jewellery, in the asset's currency, added to the metal's */
    makingValue?: number;
}

/** What a property is (Epic E57); `dwelling` when flat or house was never said. SCPI parts are bought by the unit. */
export type PropertyNature = 'apartment' | 'house' | 'dwelling' | 'land' | 'parking' | 'scpi';

/** What it is used for. A vacant property is one the user says is vacant: the app never decides it. */
export type PropertyUse = 'main_residence' | 'secondary' | 'long_let' | 'short_let' | 'vacant';

/** One word for both, for the rules that depend on them (tax levers, goals) */
export type PropertyKind = 'main_residence' | 'secondary' | 'rental' | 'vacant' | 'dwelling' | 'land' | 'parking' | 'scpi';

/** Former single field (TGLA-278), still read from vaults, backups and AI clients: see realEstateDetailsOf */
export type PropertyType = 'main_residence' | 'rental' | 'secondary' | 'land' | 'parking' | 'scpi';

/** How a rented property is let: it decides how the rents are taxed (TGLA-391). */
export type PropertyLetting = 'unfurnished' | 'furnished' | 'tourist';

/** Kind of dwelling, for the local price per m² and the price index (TGLA-279). */
export type DwellingType = 'apartment' | 'house';

/** The lease of a let property (Epic E57); amounts are for the whole property, in the asset's currency. */
export interface PropertyTenancy {
    /** Rent of a month, without the charges */
    monthlyRent?: number;
    /** Charges the tenant pays with the rent */
    monthlyCharges?: number;
    /** Day of the month the rent is due, 1 to 31 */
    dueDay?: number;
    /** YYYY-MM-DD */
    leaseStart?: string;
    leaseEnd?: string;
    /** Words of the bank statement that name the tenant or the agent: every operation with them is about this property */
    bankLabel?: string;
    /** Short let: average price of a night, and the share of the nights that are booked */
    nightlyRate?: number;
    occupancyPercent?: number;
}

/** How SCPI parts are held: it decides how their income is taxed. */
export type ScpiHolding = 'direct' | 'life_insurance' | 'bare_ownership';

/** What the statement of a SCPI says about one part (Epic E57). */
export interface ScpiFacts {
    managementCompany?: string;
    subscriptionPrice?: number;
    /** What a part is worth when it is given back */
    withdrawalPrice?: number;
    distributionRatePercent?: number;
    /** Share of the rents that come from abroad: taxed there, not twice */
    foreignSharePercent?: number;
    /** Months before the first income */
    entitlementMonths?: number;
    holding?: ScpiHolding;
}

/**
 * A property. One unit is the whole property: the purchase's quantity is the share held (0.5 for half), so the
 * position is worth value × share. For SCPI one unit is one part.
 */
export interface RealEstateDetails {
    kind: 'real_estate';
    nature: PropertyNature;
    use?: PropertyUse;
    /** Let property: bare, furnished for a long stay, or by the night */
    letting?: PropertyLetting;
    /** Let property only */
    tenancy?: PropertyTenancy;
    /** SCPI parts only */
    scpi?: ScpiFacts;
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
    /** A loose gemstone, or the stones of a piece of jewellery without weighed metal (TGLA-294) */
    stones?: Gemstone[];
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

/** Kinds of unlisted holding (TGLA-281). Crowdfunding loans and property crowdfunding are bought by the euro lent. */
export type PrivateVehicle =
    | 'startup' | 'fcpr' | 'fcpi' | 'fip'
    | 'crowdfunding_equity' | 'crowdfunding_real_estate' | 'crowdfunding_loan' | 'other';

/** What the dated values of an unlisted holding are: the price of the last funding round, a fund's NAV, an estimate. */
export type PrivateValuationBasis = 'last_round' | 'nav' | 'estimate';

/** Shares of a start-up, parts of a private equity fund, a crowdfunding investment. */
export interface PrivateEquityDetails {
    kind: 'private_equity';
    vehicle: PrivateVehicle;
    /** Company invested in, or the fund's name */
    company?: string;
    /** Crowdfunding platform or fund manager */
    platform?: string;
    valuationBasis?: PrivateValuationBasis;
    /** Crowdfunding loan: yearly interest rate, in percent */
    annualRatePercent?: number;
    /** Crowdfunding loan: day the capital is due back (YYYY-MM-DD) */
    maturityDate?: string;
}

/** Where the local price per m² comes from: the arrondissement, the commune, or the department when too few sold. */
export type DvfArea = 'arrondissement' | 'commune' | 'department';

/**
 * The automatic estimates of a property (TGLA-279), for the whole property, in euros, kept on the asset so the
 * last one still shows without network. Public data only: DVF sales (data.gouv.fr) and the Notaires-Insee index.
 */
export interface PropertyEstimate {
    /** Day the estimates were worked out (YYYY-MM-DD) */
    date: string;
    /** Median price per m² of the recent sales around the property, times its area */
    dvf?: {
        value: number;
        pricePerM2: number;
        sales: number;
        area: DvfArea;
        areaName: string;
    };
    /** Price paid, moved along the Notaires-Insee index of older dwellings from the purchase quarter */
    index?: {
        value: number;
        fromPeriod: string;
        toPeriod: string;
        fromIndex: number;
        toIndex: number;
        /** Insee series (idbank) */
        idbank: string;
        /** The last quarter is provisional */
        provisional: boolean;
    };
}

/** Last market price of a watch read with the user's own WatchCharts key (TGLA-287). */
export interface WatchPrice {
    /** Day it was read (YYYY-MM-DD) */
    date: string;
    /** WatchCharts id of the model, kept to skip the search next time */
    uuid: string;
    /** Brand and reference it was found from: another one triggers a new search */
    brand: string;
    reference: string;
    /** Market (private party) price of a used watch with box and papers */
    marketPrice: number;
    /** Same appraisal at dealer price, when given */
    dealerPrice?: number;
    /** Currency of the prices: USD unless the answer names another */
    currency: string;
    /** Name of the model as WatchCharts gives it */
    name?: string;
}

export type AssetDetails = PreciousMetalDetails | RealEstateDetails | CollectibleDetails | VehicleDetails | PrivateEquityDetails;
