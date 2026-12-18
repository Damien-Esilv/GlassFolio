/**
 * Objects held for their value (Epic E34, TGLA-280): watches, jewellery without a weighed metal, gemstones, art,
 * wine, collections. No free public price list exists for them: they are valued by dated estimates (mode
 * `manual`), kept in their valuation history.
 */
import type { CollectibleCategory, CollectibleDetails, Gemstone, Instrument } from '../../types';
import { buildGemstones } from './gemstones';

export const COLLECTIBLE_CATEGORIES: readonly CollectibleCategory[] = ['watch', 'jewellery', 'gemstone', 'art', 'wine', 'collection', 'other'];

export interface CollectibleInput {
    category: CollectibleCategory;
    brand?: string;
    model?: string;
    year?: number;
    hasCertificate?: boolean;
    /** A loose stone, or the stones of a piece of jewellery */
    stones?: Gemstone[];
}

export type CollectibleError = 'invalid_category' | 'invalid_year' | 'invalid_stones';

/** Categories that describe their stones */
const WITH_STONES: ReadonlySet<CollectibleCategory> = new Set<CollectibleCategory>(['gemstone', 'jewellery']);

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
    // A loose stone is one line of stones; jewellery may list several; other objects none. Values come from
    // the object's own dated estimates, never from the lines
    const lines = WITH_STONES.has(input.category)
        ? (input.category === 'gemstone' ? (input.stones ?? []).slice(0, 1) : input.stones ?? []).map(({ value: _value, valuedAt: _day, ...stone }) => stone)
        : [];
    const stones = buildGemstones(lines);
    if (stones.ok === false) return { ok: false, error: 'invalid_stones' };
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
            ...(stones.stones.length > 0 ? { stones: stones.stones } : {}),
        },
    };
}

/** The object details of an instrument, or null when it has none. */
export function collectibleDetailsOf(instrument: Pick<Instrument, 'details'> | null | undefined): CollectibleDetails | null {
    const details = instrument?.details;
    if (!details || details.kind !== 'collectible' || !COLLECTIBLE_CATEGORIES.includes(details.category)) return null;
    return details;
}
