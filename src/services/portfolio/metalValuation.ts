/**
 * Precious metals valued by a reference price (Epic E34, TGLA-277): the value of one coin, bar or piece of
 * jewellery is its fine metal times the metal's price, plus the coin's resale premium. The prices are the
 * gold, silver, platinum and palladium futures quoted by Yahoo Finance in US dollars per troy ounce, then
 * converted to the position's currency like any other USD quote. A piece of jewellery counts its metal without
 * premium (a floor value), plus the stones set on it and its making, entered by hand (TGLA-294).
 */
import type { Gemstone, Instrument, MetalForm, PreciousMetal, PreciousMetalDetails } from '../../types';
import { buildGemstones, jewelleryAddOn } from './gemstones';
import { JEWELLERY_FINENESS, METAL_FORMS, PRECIOUS_METALS, TROY_OUNCE_GRAMS, metalProductById } from '../../constants/metalCatalog';
import { valuationModeOf } from './valuationMode';

/** Yahoo Finance tickers of the reference prices, in USD per troy ounce. */
export const METAL_REFERENCE_TICKERS: Record<PreciousMetal, string> = {
    gold: 'GC=F',
    silver: 'SI=F',
    platinum: 'PL=F',
    palladium: 'PA=F',
};

/** Currency the reference prices are quoted in. */
export const METAL_REFERENCE_CURRENCY = 'USD';

const MAX_PREMIUM = 200;
const MAX_GRAMS = 1_000_000;

export interface MetalReference {
    ticker: string;
    /** Troy ounces of reference price that one unit is worth (fine metal, premium included) */
    ouncesPerUnit: number;
    /** Value added to the metal's, in the asset's currency: stones and making of a piece of jewellery */
    addOnValue: number;
    /** A stone has no value yet: the value shown is at least the metal's */
    partial: boolean;
}

export type MetalDetailsError =
    | 'invalid_metal' | 'invalid_form' | 'unknown_product' | 'invalid_weight' | 'invalid_fineness' | 'invalid_premium'
    | 'invalid_making_value' | 'invalid_stones';

export interface MetalDetailsInput {
    metal: PreciousMetal;
    form: MetalForm;
    productId?: string;
    /** For a free weight or jewellery: grams of one unit */
    grossWeightGrams?: number;
    /** For a free weight or jewellery: thousandths */
    fineness?: number;
    premiumPercent?: number;
    hasInvoice?: boolean;
    /** Jewellery only: stones set on it */
    stones?: Gemstone[];
    /** Jewellery only: value of its making or brand */
    makingValue?: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Checks and completes metal details: a catalog product gives its weights; a free weight or a piece of
 * jewellery gets its fine metal from weight × fineness. Jewellery never takes a premium (floor value).
 */
export function buildMetalDetails(input: MetalDetailsInput): { ok: true; details: PreciousMetalDetails } | { ok: false; error: MetalDetailsError } {
    if (!PRECIOUS_METALS.includes(input.metal)) return { ok: false, error: 'invalid_metal' };
    if (!METAL_FORMS.includes(input.form)) return { ok: false, error: 'invalid_form' };
    const premium = input.form === 'jewellery' ? 0 : input.premiumPercent ?? 0;
    if (!finite(premium) || premium < 0 || premium > MAX_PREMIUM) return { ok: false, error: 'invalid_premium' };

    const extras = {
        ...(premium > 0 ? { premiumPercent: premium } : {}),
        ...(input.hasInvoice !== undefined ? { hasInvoice: input.hasInvoice } : {}),
    };

    if (input.productId && input.form !== 'jewellery') {
        const product = metalProductById(input.productId);
        if (!product || product.metal !== input.metal || product.form !== input.form) return { ok: false, error: 'unknown_product' };
        return {
            ok: true,
            details: {
                kind: 'precious_metal',
                metal: product.metal,
                form: product.form,
                productId: product.id,
                grossWeightGrams: product.grossWeightGrams,
                fineness: product.fineness,
                fineWeightGrams: product.fineWeightGrams,
                ...extras,
            },
        };
    }

    // Stones and making belong to a piece of jewellery only
    const stones = buildGemstones(input.stones);
    if (stones.ok === false) return { ok: false, error: 'invalid_stones' };
    const making = input.makingValue;
    if (making !== undefined && !(finite(making) && making >= 0 && making <= 1e12)) return { ok: false, error: 'invalid_making_value' };
    const jewellery = input.form === 'jewellery'
        ? { ...(stones.stones.length > 0 ? { stones: stones.stones } : {}), ...(making ? { makingValue: making } : {}) }
        : {};

    const gross = input.grossWeightGrams;
    if (!finite(gross) || gross <= 0 || gross > MAX_GRAMS) return { ok: false, error: 'invalid_weight' };
    const fineness = input.fineness ?? (input.form === 'jewellery' ? JEWELLERY_FINENESS[input.metal][0] : 999.9);
    if (!finite(fineness) || fineness <= 0 || fineness > 1000) return { ok: false, error: 'invalid_fineness' };
    return {
        ok: true,
        details: {
            kind: 'precious_metal',
            metal: input.metal,
            form: input.form,
            grossWeightGrams: gross,
            fineness,
            fineWeightGrams: Math.round(gross * fineness * 1000) / 1_000_000,
            ...extras,
            ...jewellery,
        },
    };
}

/** The metal details of an instrument, when it has well-formed ones. */
export function metalDetailsOf(instrument: Pick<Instrument, 'details'> | undefined): PreciousMetalDetails | undefined {
    const details = instrument?.details;
    if (!details || details.kind !== 'precious_metal') return undefined;
    if (!PRECIOUS_METALS.includes(details.metal) || !finite(details.fineWeightGrams) || details.fineWeightGrams <= 0) return undefined;
    return details;
}

/** Troy ounces of reference price one unit is worth: its fine metal, plus the premium unless it is jewellery. */
export function ouncesPerUnit(details: PreciousMetalDetails): number {
    const premium = details.form === 'jewellery' ? 0 : Math.max(0, details.premiumPercent ?? 0);
    return (details.fineWeightGrams / TROY_OUNCE_GRAMS) * (1 + premium / 100);
}

/** The reference an instrument is valued by, or null when it is not valued by a reference price. */
export function metalReferenceOf(instrument: Pick<Instrument, 'type' | 'valuationMode' | 'details'> | undefined): MetalReference | null {
    if (!instrument || valuationModeOf(instrument) !== 'reference') return null;
    const details = metalDetailsOf(instrument);
    if (!details) return null;
    const addOn = details.form === 'jewellery' ? jewelleryAddOn(details) : { value: 0, partial: false };
    return { ticker: METAL_REFERENCE_TICKERS[details.metal], ouncesPerUnit: ouncesPerUnit(details), addOnValue: addOn.value, partial: addOn.partial };
}

/**
 * Value of one unit from a price per troy ounce already in the asset's currency, rounded to the cent: the metal,
 * plus the stones and making of a piece of jewellery.
 */
export const unitValueFromOuncePrice = (pricePerOunce: number, reference: Pick<MetalReference, 'ouncesPerUnit' | 'addOnValue'>): number =>
    Math.round((pricePerOunce * reference.ouncesPerUnit + reference.addOnValue) * 100) / 100;
