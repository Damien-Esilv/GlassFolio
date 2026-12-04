/**
 * Objects held for their value (Epic E34, TGLA-280): watches, jewellery without a weighed metal, gemstones, art,
 * wine, collections. No free public price list exists for them: they are valued by dated estimates (mode
 * `manual`), kept in their valuation history.
 */
import type { CollectibleCategory, CollectibleDetails, Instrument } from '../../types';

export const COLLECTIBLE_CATEGORIES: readonly CollectibleCategory[] = ['watch', 'jewellery', 'gemstone', 'art', 'wine', 'collection', 'other'];

export interface CollectibleInput {
    category: CollectibleCategory;
    brand?: string;
    model?: string;
    year?: number;
    hasCertificate?: boolean;
}

export type CollectibleError = 'invalid_category' | 'invalid_year';

const MAX_TEXT = 80;
/** Oldest year accepted: a coin or a painting can be centuries old */
const MIN_YEAR = 1000;

const cleanText = (text: string | undefined): string | undefined => {
    const value = text?.trim().slice(0, MAX_TEXT);
    return value ? value : undefined;
};

/** A year from MIN_YEAR up to the current year. */
export const isValidYear = (year: number | undefined): boolean =>
    year === undefined || (Number.isInteger(year) && year >= MIN_YEAR && year <= new Date().getFullYear());

export function buildCollectibleDetails(input: CollectibleInput): { ok: true; details: CollectibleDetails } | { ok: false; error: CollectibleError } {
    if (!COLLECTIBLE_CATEGORIES.includes(input.category)) return { ok: false, error: 'invalid_category' };
    if (!isValidYear(input.year)) return { ok: false, error: 'invalid_year' };
    const brand = cleanText(input.brand);
    const model = cleanText(input.model);
    return {
        ok: true,
        details: {
            kind: 'collectible',
            category: input.category,
            ...(brand ? { brand } : {}),
            ...(model ? { model } : {}),
            ...(input.year !== undefined ? { year: input.year } : {}),
            ...(input.hasCertificate ? { hasCertificate: true } : {}),
        },
    };
}

/** The object details of an instrument, or null when it has none. */
export function collectibleDetailsOf(instrument: Pick<Instrument, 'details'> | null | undefined): CollectibleDetails | null {
    const details = instrument?.details;
    if (!details || details.kind !== 'collectible' || !COLLECTIBLE_CATEGORIES.includes(details.category)) return null;
    return details;
}
