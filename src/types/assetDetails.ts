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

export type AssetDetails = PreciousMetalDetails;
