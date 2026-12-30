/**
 * Duties on what is given or left in France (Epic E59 — TGLA-390; shared with estates since Epic E60 — TGLA-430):
 * allowances and scales by tie, what the gifts of the last fifteen years used of them, and the levy on life insurance.
 * Every figure comes from the registry.
 */
import type { FrParams } from '../../registry/schema';
import { addYears } from '../../engine/levers';
import { isInForce, LIQUID_KINDS, type EstateView } from '../../estate/estate';
import { sum } from '../../estate/family';
import type { GiverTie } from '../../windfall/windfall';
import { scaleTax } from './incomeTax';

export const DIRECT_LINE: ReadonlySet<GiverTie> = new Set<GiverTie>(['parent', 'grandparent', 'great_grandparent', 'child']);

/** Duties are rounded to the nearest euro, 0.50 upwards (BOFiP, BOI-ENR-DG-30, § 100); the tiny correction removes binary noise. */
const wholeEuros = (value: number): number => Math.round(value + 1e-6);

/** Allowance on gifts, by what the giver is to the one who receives. */
export function giftAllowance(tie: GiverTie, { gifts }: FrParams): number {
    switch (tie) {
        case 'parent':
        case 'child': return gifts.childAllowance.value;
        case 'grandparent': return gifts.grandchildAllowance.value;
        case 'great_grandparent': return gifts.greatGrandchildAllowance.value;
        case 'spouse': return gifts.spouseAllowance.value;
        case 'sibling': return gifts.siblingAllowance.value;
        case 'uncle_aunt': return gifts.nephewAllowance.value;
        default: return 0;
    }
}

/** Between parents and children, brothers and sisters, uncles and nephews, gifts and estates share one allowance. */
const SHARED_ALLOWANCE: ReadonlySet<GiverTie> = new Set<GiverTie>(['parent', 'child', 'sibling', 'uncle_aunt']);

/** What is left of the allowance on an estate, once the gifts of the last fifteen years have used theirs. */
export const estateAllowance = (tie: GiverTie, used: number, params: FrParams): number =>
    (SHARED_ALLOWANCE.has(tie) ? Math.max(0, giftAllowance(tie, params) - used) : params.estates.defaultAllowance.value);

/** Rates that rise with the amount; everyone else pays one rate on all of it */
const scaleOf = (tie: GiverTie, { gifts }: FrParams): FrParams['gifts']['lineScale'] | undefined =>
    (DIRECT_LINE.has(tie) ? gifts.lineScale : tie === 'spouse' ? gifts.spouseScale : tie === 'sibling' ? gifts.siblingScale : undefined);
export const hasScale = (tie: GiverTie, params: FrParams): boolean => scaleOf(tie, params) !== undefined;

function duties(tie: GiverTie, amount: number, params: FrParams): number {
    const scale = scaleOf(tie, params);
    return scale ? scaleTax(amount, scale.value) : amount * (tie === 'unrelated' ? params.gifts.unrelatedRate : params.gifts.relativeRate).value;
}

/** What the scale adds for an amount that comes on top of what it has taxed already. */
export const dutiesOnTop = (tie: GiverTie, taxed: number, amount: number, params: FrParams): number =>
    wholeEuros(duties(tie, taxed + amount, params) - duties(tie, taxed, params));

/** The family gift of money on a day: what is free, and the age its giver must be under. A law can raise it for a while, whatever that age. */
export const familyCashOn = (day: string, { gifts, reducedGifts }: FrParams): { limit: number; beforeAge: number } => (reducedGifts && isInForce(reducedGifts, day)
    ? { limit: reducedGifts.familyCash.value, beforeAge: Infinity }
    : { limit: gifts.familyCash.value, beforeAge: gifts.familyCashDonorBeforeAge.value });

/** A gift between the same two people, as the duties see it */
export interface CountedGift {
    /** ISO day */
    date: string;
    amount: number;
    /** Money given within the family by someone young enough to an adult: it has an exemption of its own */
    familyCash: boolean;
}

export interface GiftSplit {
    date: string;
    familyCash: number;
    allowance: number;
    taxable: number;
    /** Allowance still there for the next gift */
    left: number;
}

/**
 * How each gift of one person to another was shared between the family exemption, the allowance and the taxable part,
 * oldest first: each only counts what was used in the fifteen years before it.
 */
export function splitGifts(tie: GiverTie, gifts: readonly CountedGift[], params: FrParams): GiftSplit[] {
    const splits: GiftSplit[] = [];
    for (const gift of gifts) {
        const used = usedBefore(splits, gift.date, params);
        const familyCash = gift.familyCash ? Math.min(gift.amount, Math.max(0, familyCashOn(gift.date, params).limit - used.familyCash)) : 0;
        const free = Math.max(0, giftAllowance(tie, params) - used.allowance);
        const allowance = Math.min(gift.amount - familyCash, free);
        splits.push({ date: gift.date, familyCash, allowance, taxable: gift.amount - familyCash - allowance, left: free - allowance });
    }
    return splits;
}

export function usedBefore(splits: readonly GiftSplit[], date: string, params: FrParams): { familyCash: number; allowance: number; taxable: number; count: number } {
    const recent = splits.filter(split => addYears(split.date, params.gifts.renewalAfter.value) > date);
    const sum = (key: 'familyCash' | 'allowance' | 'taxable'): number => recent.reduce((total, split) => total + split[key], 0);
    return { familyCash: sum('familyCash'), allowance: sum('allowance'), taxable: sum('taxable'), count: recent.length };
}

/** What one more gift pays, after those made before it. */
export function addGift(tie: GiverTie, earlier: readonly CountedGift[], gift: CountedGift, params: FrParams): { split: GiftSplit; used: ReturnType<typeof usedBefore>; duty: number } {
    const splits = splitGifts(tie, [...earlier, gift], params);
    const split = splits[splits.length - 1];
    const used = usedBefore(splits.slice(0, -1), gift.date, params);
    return { split, used, duty: dutiesOnTop(tie, used.taxable, split.taxable, params) };
}

/** The levy on life insurance paid into before 70: each beneficiary has one allowance for every contract of a person, or `share` of it. */
export function lifeInsuranceLevy(amount: number, received: number, { lifeInsurance, estates }: FrParams, share = 1): { allowance: number; taxable: number; duty: number } {
    const free = lifeInsurance.deathAllowancePerBeneficiary.value * share;
    const taxed = Math.max(0, received - free);
    const taxable = Math.max(0, received + amount - free) - taxed;
    const scale = estates.lifeInsuranceScale.value;
    return { allowance: amount - taxable, taxable, duty: wholeEuros(scaleTax(taxed + taxable, scale) - scaleTax(taxed, scale)) };
}

/** A payment every six months at most, over a time that is longer when most of the estate is hard to sell (CGI, art. 1717, ann. III, art. 396 to 404 A) */
export function instalmentsOf(tax: number, { assets }: Pick<EstateView, 'assets'>, { afterDeath }: FrParams): { each: number; count: number; years: number } {
    const worth = (counted: typeof assets): number => sum(counted.map(({ value, part }) => value * part));
    const hard = worth(assets.filter(({ kind }) => !LIQUID_KINDS.has(kind)));
    const years = (hard >= worth(assets) * afterDeath.hardToSellShare.value ? afterDeath.hardToSellWithin : afterDeath.instalmentsWithin).value;
    const count = 2 * years + 1;
    return { each: Math.round(tax / count), count, years };
}
