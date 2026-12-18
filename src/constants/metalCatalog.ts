/**
 * Catalog of common bullion coins and bars (Epic E34, TGLA-277): weight, fineness and fine metal of one unit,
 * from the issuers' published specifications. A coin or bar not listed is entered with its own weight and
 * fineness. Names are translated under portfolio:metals.products.<id>.
 */
import type { MetalForm, PreciousMetal } from '../types';

/** One troy ounce in grams: the unit of the gold, silver, platinum and palladium prices. */
export const TROY_OUNCE_GRAMS = 31.1034768;

export interface MetalProduct {
    id: string;
    metal: PreciousMetal;
    form: Exclude<MetalForm, 'jewellery'>;
    /** Weight of one unit, grams */
    grossWeightGrams: number;
    /** Thousandths */
    fineness: number;
    /** Fine metal in one unit, grams */
    fineWeightGrams: number;
}

const coin = (id: string, metal: PreciousMetal, grossWeightGrams: number, fineness: number, fineWeightGrams?: number): MetalProduct => ({
    id,
    metal,
    form: 'coin',
    grossWeightGrams,
    fineness,
    fineWeightGrams: fineWeightGrams ?? Math.round(grossWeightGrams * fineness) / 1000,
});

/** A bar's stamped weight is its weight; its fine metal is that weight times its fineness. */
const bar = (metal: PreciousMetal, grams: number, fineness: number, id = `${metal}_bar_${grams}g`): MetalProduct => ({
    id,
    metal,
    form: 'bar',
    grossWeightGrams: grams,
    fineness,
    fineWeightGrams: Math.round(grams * fineness * 1000) / 1_000_000,
});

/** One ounce of fine metal: what the bullion coins of one ounce contain, whatever their alloy. */
const OUNCE = Math.round(TROY_OUNCE_GRAMS * 10_000) / 10_000;

export const METAL_PRODUCTS: readonly MetalProduct[] = [
    // Gold coins
    coin('napoleon_20f', 'gold', 6.4516, 900),
    coin('napoleon_10f', 'gold', 3.2258, 900),
    coin('vreneli_20f', 'gold', 6.4516, 900),
    coin('sovereign', 'gold', 7.9881, 916.7, 7.3224),
    coin('half_sovereign', 'gold', 3.9940, 916.7, 3.6612),
    coin('krugerrand_1oz', 'gold', 33.9305, 916.7, OUNCE),
    coin('maple_leaf_gold_1oz', 'gold', OUNCE, 999.9, OUNCE),
    coin('philharmonic_gold_1oz', 'gold', OUNCE, 999.9, OUNCE),
    coin('american_eagle_gold_1oz', 'gold', 33.931, 916.7, OUNCE),
    coin('britannia_gold_1oz', 'gold', OUNCE, 999.9, OUNCE),
    coin('mexican_50_pesos', 'gold', 41.666, 900, 37.4994),
    coin('us_20_dollars', 'gold', 33.436, 900),
    // Silver coins
    coin('maple_leaf_silver_1oz', 'silver', OUNCE, 999.9, OUNCE),
    coin('philharmonic_silver_1oz', 'silver', OUNCE, 999, OUNCE),
    coin('american_eagle_silver_1oz', 'silver', OUNCE, 999, OUNCE),
    coin('britannia_silver_1oz', 'silver', OUNCE, 999, OUNCE),
    coin('hercule_50f', 'silver', 30, 900),
    coin('hercule_10f', 'silver', 25, 900),
    coin('semeuse_5f', 'silver', 12, 835),
    // Platinum coin
    coin('maple_leaf_platinum_1oz', 'platinum', OUNCE, 999.5, OUNCE),
    // Gold bars
    bar('gold', 1000, 999.9),
    bar('gold', 500, 999.9),
    bar('gold', 250, 999.9),
    bar('gold', 100, 999.9),
    bar('gold', 50, 999.9),
    bar('gold', 20, 999.9),
    bar('gold', 10, 999.9),
    bar('gold', 5, 999.9),
    bar('gold', OUNCE, 999.9, 'gold_bar_1oz'),
    // Silver bars
    bar('silver', 1000, 999),
    bar('silver', 500, 999),
    bar('silver', 100, 999),
    // Platinum bar
    bar('platinum', OUNCE, 999.5, 'platinum_bar_1oz'),
];

export const PRECIOUS_METALS: readonly PreciousMetal[] = ['gold', 'silver', 'platinum', 'palladium'];
export const METAL_FORMS: readonly MetalForm[] = ['coin', 'bar', 'jewellery'];

/** Common hallmarks of jewellery, in thousandths (18 carats = 750), the most usual first. */
export const JEWELLERY_FINENESS: Record<PreciousMetal, readonly number[]> = {
    gold: [750, 585, 375, 916, 999],
    silver: [925, 800, 999],
    platinum: [950, 900],
    palladium: [950, 500],
};

export const metalProductById = (id: string | undefined): MetalProduct | undefined =>
    id ? METAL_PRODUCTS.find(product => product.id === id) : undefined;
