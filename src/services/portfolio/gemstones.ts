/**
 * Gemstones (Epic E34, TGLA-294): the stones set on a piece of jewellery, or a loose stone. No free price list
 * exists (the Rapaport list and IDEX data are sold by subscription), so each set of stones takes an estimated,
 * dated value. A piece of jewellery is worth its metal at the market price, plus its stones, plus its making
 * or brand; a stone not estimated yet leaves the value partial, never blocking the entry.
 */
import type { Gemstone, GemstoneType } from '../../types';
import { toDay } from './valuationHistory';

export const GEMSTONE_TYPES: readonly GemstoneType[] = ['diamond', 'ruby', 'sapphire', 'emerald', 'pearl', 'other'];

/** Laboratories offered for a certificate; any other name can be typed. */
export const GEM_LABS: readonly string[] = ['GIA', 'HRD', 'IGI', 'LFG', 'SSEF', 'Gübelin'];

export const MAX_STONE_LINES = 50;
const MAX_COUNT = 10_000;
const MAX_CARATS = 10_000;
const MAX_TEXT = 40;
const MAX_VALUE = 1e12;

export type GemstoneError = 'invalid_stone_type' | 'invalid_stone_count' | 'invalid_carats' | 'invalid_stone_value' | 'too_many_stones';

const cleanText = (text: string | undefined): string | undefined => {
    const value = text?.trim().slice(0, MAX_TEXT);
    return value ? value : undefined;
};

/** Checks and cleans one line of stones. */
export function buildGemstone(input: Gemstone): { ok: true; stone: Gemstone } | { ok: false; error: GemstoneError } {
    if (!GEMSTONE_TYPES.includes(input.type)) return { ok: false, error: 'invalid_stone_type' };
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > MAX_COUNT) return { ok: false, error: 'invalid_stone_count' };
    if (input.caratWeight !== undefined && !(Number.isFinite(input.caratWeight) && input.caratWeight > 0 && input.caratWeight <= MAX_CARATS)) {
        return { ok: false, error: 'invalid_carats' };
    }
    if (input.value !== undefined && !(Number.isFinite(input.value) && input.value >= 0 && input.value <= MAX_VALUE)) {
        return { ok: false, error: 'invalid_stone_value' };
    }
    const valuedAt = input.value !== undefined && input.valuedAt ? toDay(input.valuedAt) : null;
    const texts = {
        name: input.type === 'other' ? cleanText(input.name) : undefined,
        color: cleanText(input.color),
        clarity: cleanText(input.clarity),
        lab: cleanText(input.lab),
        certificateNumber: cleanText(input.certificateNumber),
    };
    return {
        ok: true,
        stone: {
            type: input.type,
            count: input.count,
            ...(input.caratWeight !== undefined ? { caratWeight: input.caratWeight } : {}),
            ...Object.fromEntries(Object.entries(texts).filter(([, value]) => value !== undefined)),
            ...(input.value !== undefined ? { value: Math.round(input.value * 100) / 100 } : {}),
            ...(valuedAt ? { valuedAt } : {}),
        },
    };
}

/** Checks a list of stones; the first problem found, with the line it is on. */
export function buildGemstones(stones: Gemstone[] | undefined): { ok: true; stones: Gemstone[] } | { ok: false; error: GemstoneError; line?: number } {
    if (!stones || stones.length === 0) return { ok: true, stones: [] };
    if (stones.length > MAX_STONE_LINES) return { ok: false, error: 'too_many_stones' };
    const built: Gemstone[] = [];
    for (const [index, stone] of stones.entries()) {
        const result = buildGemstone(stone);
        if (result.ok === false) return { ok: false, error: result.error, line: index };
        built.push(result.stone);
    }
    return { ok: true, stones: built };
}

/** What a piece of jewellery adds to its metal: its stones and its making, and whether a stone has no value yet. */
export function jewelleryAddOn(details: { stones?: Gemstone[]; makingValue?: number } | null | undefined): { value: number; partial: boolean } {
    let value = Math.max(0, details?.makingValue ?? 0);
    let partial = false;
    for (const stone of details?.stones ?? []) {
        if (stone.value === undefined) partial = true;
        else value += Math.max(0, stone.value);
    }
    return { value: Math.round(value * 100) / 100, partial };
}

/** Total weight of the stones, in carats (stones without a weight count for nothing). */
export const totalCarats = (stones: Gemstone[] | undefined): number =>
    Math.round((stones ?? []).reduce((sum, stone) => sum + (stone.caratWeight ?? 0) * stone.count, 0) * 1000) / 1000;
