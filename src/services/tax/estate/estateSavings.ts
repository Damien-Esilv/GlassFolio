/**
 * Ways to pay less on an estate (Epic E60 — TGLA-434). Each country says what can be done and what the file becomes
 * then; it is worked out like today's, for both deaths of a couple, and set beside it. Each one counts alone, and
 * nothing supposed is ever saved.
 */
import { addMonths } from '../engine/levers';
import { round2 } from '../engine/report';
import {
    estimateEstate, isUnited, LIQUID_KINDS, otherSide, PARTNER, shareOf, totalTax, viewOf,
    type EstateAsset, type EstateEstimate, type EstateFile, type EstateGift, type EstateGiven, type EstateGiver, type EstateLever, type EstateLeverContext, type EstateSide, type EstateSpec,
    type EstateTask, type EstateView, type EstateWay, type PartnerOption,
} from './estate';
import { childrenOf, sum } from './family';
import { amountsOf, legaciesOf } from './sharing';

/** A way the law allows, with what it changes for a file when it fits it. */
export interface EstateSaving extends EstateWay, Omit<EstateLever, 'id' | 'file' | 'protects'> {
    /** Tax of every death without it, then with it and what is paid at once, both once it counts; absent when it is only explained */
    tax?: { before: number; after: number; saving: number };
    /** For a step of a plan: when the whole plan counts, which is the day of its tax. Otherwise that day is `after`. */
    taxIn?: EstateLever['after'];
    /** What the partner has after the first death, when it changes */
    partner?: { before: number; after: number };
}

/** Its own among those of a file: two homes can be given */
export const keyOf = ({ id, about = [] }: Pick<EstateSaving, 'id' | 'about'>): string => [id, ...about].join('-');

/** With the file as it would be then */
export type WorkedOut = EstateSaving & Pick<EstateLever, 'file'>;

/** Below this, a difference is only rounding */
export const NOTICEABLE = 1;

/** Sorts on the first of several figures that differs enough to be noticed. */
export const firstGap = (one: readonly number[], other: readonly number[]): number =>
    one.map((value, index) => value - other[index]).find(gap => Math.abs(gap) >= NOTICEABLE) ?? 0;

/** Children and those who take their place; without any, whoever else inherits and pays for it, a partner the law does not know included. */
function heirsOf(spec: EstateSpec, file: EstateFile, side: EstateSide, day: string): EstateGiver['heirs'] {
    const view = viewOf(file, side, day);
    const children = childrenOf(view.people);
    if (children.length > 0) return children;
    const assets = view.assets.map(asset => ({ ...asset, part: 1, partnerPart: 0 }));
    const alone = isUnited(view.union) ? { union: 'single' as const, partner: null } : {};
    const heirs = spec.estimate({ ...view, ...alone, assets }).heirs.filter(({ exempt }) => !exempt);
    const all = sum(heirs.map(({ total }) => total));
    return all > 0 ? heirs.map(({ personId, total }) => ({ personId, part: total / all })) : [];
}

type Invested = EstateGiver['invested'];

/** Investments set end to end, from one amount to another */
const between = (invested: Invested, from: number, to: number): Invested => invested.flatMap(({ kind, value, gain }, index) => {
    const start = sum(invested.slice(0, index).map(before => before.value));
    const part = value > 0 ? (Math.min(to, start + value) - Math.max(from, start)) / value : 0;
    return part > 0 ? [{ kind, value: value * part, gain: gain * part }] : [];
});

/** The gain in what someone has of a thing: never more than its value */
export const gainOf = (asset: EstateAsset, file: EstateFile, side: EstateSide): number => Math.min(asset.gain ?? 0, asset.value) * shareOf(asset, file, side);

/** The gain in the first investments, for this much */
export const gainIn = (invested: Invested, amount: number): number => sum(between(invested, 0, amount).map(({ gain }) => gain));

/** Those who can still act. What they keep is taken off the savings of both in the same proportion, investments last; a debt is paid with what is the least worth giving. */
function giversOf(spec: EstateSpec, file: EstateFile, sides: readonly EstateSide[], day: string): EstateGiver[] {
    const things = file.assets.filter(({ kind }) => LIQUID_KINDS.has(kind) && kind !== 'savings').sort((one, other) => spec.givenFirst(one) - spec.givenFirst(other));
    const owned = sides.map(side => {
        const money = sum(file.assets.filter(({ kind }) => kind === 'savings').map(asset => asset.value * shareOf(asset, file, side)));
        const owed = sum(file.debts.filter(({ assetId, insured }) => !assetId && !insured).map(debt => debt.amount * shareOf(debt, file, side)));
        const held = things.map(asset => ({ kind: asset.kind, value: asset.value * shareOf(asset, file, side), gain: gainOf(asset, file, side) }));
        const liquid = Math.max(0, money + sum(held.map(({ value }) => value)) - owed);
        const savings = Math.max(0, Math.min(money, liquid));
        // Money below zero: that much of the first ones is given already
        const given = Math.max(0, -money);
        return { side, savings, liquid, invested: between(held, given, given + liquid - savings) };
    });
    const { keep = 0 } = file.aims ?? {};
    const free = (all: number): number => (all > keep ? 1 - keep / all : 0);
    const [ofSavings, ofAll] = [free(sum(owned.map(({ savings }) => savings))), free(sum(owned.map(({ liquid }) => liquid)))];
    return owned.map(({ side, savings, liquid, invested }) => ({ side, view: viewOf(file, side, day), heirs: heirsOf(spec, file, side, day), savings: savings * ofSavings, liquid: liquid * ofAll, invested }));
}

// ---- What a country's levers are made of ----

/** Whole amounts; the tiny correction removes binary noise */
const whole = (amount: number): number => Math.floor(amount + 1e-6);

/** A sum shared out in whole amounts: what rounding leaves goes to the first ones. */
function wholeParts(parts: readonly number[], amount: number): number[] {
    const all = sum(parts);
    const upTo = parts.map((_, index) => Math.ceil(whole(amount) * sum(parts.slice(0, index + 1)) / all - 1e-6));
    return upTo.map((value, index) => value - (upTo[index - 1] ?? 0));
}

const toEach = (people: ReadonlyArray<{ personId: string }>, amounts: readonly number[]): EstateGiven[] =>
    people.map(({ personId }, index) => ({ personId, amount: amounts[index] })).filter(({ amount }) => amount > 0);

/** What each can receive, reduced in the same proportion when there is not enough. */
export function within(limits: readonly EstateGiven[], available: number): EstateGiven[] {
    const most = limits.map(({ amount }) => amount);
    return toEach(limits, wholeParts(most, Math.min(available, sum(most))).map((amount, index) => Math.min(amount, whole(most[index]))));
}

/** A sum between people, by their parts. */
export const inParts = (heirs: EstateGiver['heirs'], amount: number): EstateGiven[] => toEach(heirs, wholeParts(heirs.map(({ part }) => part), amount));

export interface GivenBy {
    giver: EstateGiver;
    given: readonly EstateGiven[];
}

/** Those a thing belongs to, each with who would receive it: the heir their will leaves it to, else all of them; nobody when it is for someone else. */
export function ownersOf({ file, givers }: Pick<EstateLeverContext, 'file' | 'givers'>, asset: EstateAsset): EstateGiver[] {
    return givers.filter(({ side }) => shareOf(asset, file, side) > 0).map((giver): EstateGiver => {
        const named = legaciesOf(giver.view, 0, 0, () => 0).filter(({ assetId }) => assetId === asset.id).map(({ personId }) => personId);
        if (named.length === 0) return giver;
        const areHeirs = named.every(id => giver.heirs.some(({ personId }) => personId === id));
        return { ...giver, heirs: areHeirs ? named.map(personId => ({ personId, part: 1 / named.length })) : [] };
    });
}

/** What each person receives from both of a couple, and who gives. */
export function givenIn(gifts: readonly GivenBy[]): Required<Pick<EstateLever, 'given' | 'from'>> {
    const all = gifts.flatMap(({ given }) => given);
    return {
        given: [...new Set(all.map(({ personId }) => personId))].map(personId => ({ personId, amount: amountsOf(all.filter(gift => gift.personId === personId)) })),
        from: gifts.map(({ giver: { side } }) => side),
    };
}

/** The file without money one of them no longer has: the same sum, negative, is shared out like the rest whatever the law. */
export const lessMoney = (file: EstateFile, { side }: Pick<EstateGiver, 'side'>, amount: number): EstateFile =>
    ({ ...file, assets: [...file.assets, { id: `spent-${file.assets.length}`, kind: 'savings', label: '', value: -amount, owner: side }] });

/** The file once gifts are made. */
export const withGifts = (file: EstateFile, gifts: readonly GivenBy[], gift: Pick<EstateGift, 'date' | 'familyCash'>): EstateFile => ({
    ...file,
    gifts: [...file.gifts, ...gifts.flatMap(({ giver: { side }, given }) => given.map(({ personId, amount }) => ({ ...gift, from: side, personId, amount }))).map((made, index) => ({ ...made, id: `given-${file.gifts.length + index}` }))],
});

/** A thing given: it is a gift, and theirs no longer. */
export const givingThing = (file: EstateFile, { id }: EstateAsset, gifts: readonly GivenBy[], gift: Pick<EstateGift, 'date'>): EstateFile =>
    withGifts({ ...file, assets: file.assets.filter(asset => asset.id !== id) }, gifts, gift);

/** Gifts of money: they are made, and the money is gone. */
export const givingMoney = (file: EstateFile, gifts: readonly GivenBy[], gift: Pick<EstateGift, 'date' | 'familyCash'>): EstateFile =>
    withGifts(gifts.reduce((current, { giver, given }) => lessMoney(current, giver, amountsOf(given)), file), gifts, gift);

/** Tax that someone pays when they give, from what is theirs: this money leaves the estate too. */
export const paying = (file: EstateFile, taxes: ReadonlyArray<{ giver: EstateGiver; tax: number }>): EstateFile =>
    taxes.reduce((current, { giver, tax }) => (tax > 0 ? lessMoney(current, giver, tax) : current), file);

/** Without the keys nobody can have the coins: said wherever someone has some. */
export const coinKeys = ({ file }: EstateLeverContext): EstateLever[] => {
    const amount = sum(file.assets.filter(({ kind }) => kind === 'crypto').map(({ value }) => value));
    return amount > 0 ? [{ id: 'coinKeys', here: { amount } }] : [];
};
/** And looking for them, once someone who had some has died. */
export const coinTask = ({ assets }: EstateView, source: Pick<EstateTask, 'legalRef' | 'officialUrl'>): EstateTask[] =>
    (assets.some(({ kind, part }) => kind === 'crypto' && part > 0) ? [{ id: 'coins', ...source }] : []);

/** The same couple once married, or in a civil partnership: each keeps what is theirs, and a will still says what it said. */
export function onceUnited(file: EstateFile, regime?: EstateFile['regime']): EstateFile | null {
    if (file.union !== 'cohabiting') return null;
    const wishes = Object.fromEntries(Object.entries(file.wishes).map(([side, { partner, ...wish }]) => [side, { ...wish, ...(partner && partner !== 'nothing' ? { partner } : {}) }]));
    return { ...file, union: 'married', wishes, ...(regime ? { regime } : {}) };
}

/**
 * What the partner could best be left, never nothing: for the least tax on both deaths, or for what they would have,
 * as the couple prefers. When only a deed can leave it, what needs none comes next.
 */
export function bestShares({ file, givers: [{ side }], taxOf, keptOf }: EstateLeverContext, options: readonly PartnerOption[]): Array<{ option: PartnerOption; file: EstateFile }> {
    if (!isUnited(file.union)) return [];
    const ranked = options.filter(({ id }) => id !== 'nothing').map(option => {
        const changed = { ...file, wishes: { ...file.wishes, [side]: { ...file.wishes[side], partner: option.id } } };
        const [tax, kept] = [taxOf(changed), keptOf(changed)];
        return { option, file: changed, order: [...(file.aims?.first === 'partner' ? [-kept, tax] : [tax, -kept]), Number(option.needsDeed)] };
    }).sort((one, other) => firstGap(one.order, other.order));
    const [best] = ranked;
    const withoutDeed = ranked.find(({ option }) => !option.needsDeed);
    return [best, ...(withoutDeed && withoutDeed !== best ? [withoutDeed] : [])].map(({ option, file: changed }) => ({ option, file: changed }));
}

// ---- The comparison ----

/** How long something takes to count; at once when there is none */
export type Delay = EstateLever['after'];
const monthsOf = (after: Delay): number => (after ? after.count * (after.unit === 'years' ? 12 : 1) : 0);
/** The longest wait of two; none is the shortest */
export const longest = (one: Delay, other: Delay): Delay => (monthsOf(other) > monthsOf(one) ? other : one);

/** The day it counts: what is old enough by then is forgotten, everyone is that much older, and what the law already says of that day applies. */
export const dayIn = (day: string, after: Delay): string => (after ? addMonths(day, monthsOf(after)) : day);

/** What the partner has once `side` has died: what was theirs already, and what they receive. */
function keptByPartner(file: EstateFile, side: EstateSide, day: string, { first }: EstateEstimate): number {
    const { assets, debts } = viewOf(file, side, day);
    const received = first.heirs.filter(({ personId }) => personId === PARTNER).map(({ total, tax }) => total - tax);
    return round2(sum([...assets.map(({ value, partnerPart }) => value * partnerPart), ...debts.map(({ amount, partnerPart }) => -amount * partnerPart), ...received]));
}

/** What a file comes to: the tax of every death, and what the partner has after the first one. */
export interface EstateOutcome {
    tax: number;
    partner: number;
}

export function outcomeOf(spec: EstateSpec, file: EstateFile, side: EstateSide, day: string): EstateOutcome {
    const estimate = estimateEstate(spec, file, side, day);
    return { tax: totalTax(estimate), partner: keptByPartner(file, side, day, estimate) };
}

/** What changes from one to the other. */
export const changeOf = (before: EstateOutcome, after: EstateOutcome): Required<Pick<EstateSaving, 'tax'>> & Pick<EstateSaving, 'partner'> => ({
    tax: { before: before.tax, after: after.tax, saving: round2(before.tax - after.tax) },
    ...(Math.abs(after.partner - before.partner) >= NOTICEABLE ? { partner: { before: before.partner, after: after.partner } } : {}),
});

/**
 * Every way that fits the file and changes something, or `only` some of them. `wait`: how long the plan it would join
 * takes to count. `seenOn`: the day the deaths are worked out for, when what is done on two days is compared.
 */
export function workOut(spec: EstateSpec, file: EstateFile, side: EstateSide, day: string, { wait, only, seenOn = day }: { wait?: Delay; only?: readonly string[]; seenOn?: string } = {}): WorkedOut[] {
    const outcome = (of: EstateFile, after: Delay): EstateOutcome => outcomeOf(spec, of, side, dayIn(seenOn, after));
    const sides = file.partner ? [side, otherSide(side)] : [side];
    const then = dayIn(seenOn, wait);
    const deathsIn = (after: Delay): EstateEstimate => estimateEstate(spec, file, side, dayIn(seenOn, longest(wait, after)));
    const levers = spec.levers({
        file, day, givers: giversOf(spec, file, sides, day), deaths: deathsIn(undefined), deathsIn,
        taxOf: (changed, on = then) => totalTax(estimateEstate(spec, changed, side, on)), keptOf: changed => outcomeOf(spec, changed, side, then).partner,
    });
    const ways = spec.ways(day).filter(({ id }) => !only || only.includes(id));
    return levers.flatMap(({ protects = false, ...lever }): WorkedOut[] => {
        const way = ways.find(({ id }) => id === lever.id);
        if (!way) return [];
        if (!lever.file) return [{ ...way, ...lever }];
        const after = longest(wait, lever.after);
        const then = outcome(lever.file, after);
        const change = changeOf(outcome(file, after), { ...then, tax: round2(then.tax + (lever.cost ?? 0)) });
        const isBetter = change.partner !== undefined && change.partner.after > change.partner.before;
        return change.tax.saving < NOTICEABLE && !(protects && isBetter) ? [] : [{ ...way, ...lever, ...change }];
    });
}

/** What can be done to pay less when `side` dies on `day`, the most useful first; then what is only explained. */
export function compareSavings(spec: EstateSpec, file: EstateFile, side: EstateSide, day: string): EstateSaving[] {
    const rank = ({ tax }: EstateSaving): number => tax?.saving ?? Number.NEGATIVE_INFINITY;
    return workOut(spec, file, side, day).map(({ file: _file, ...saving }) => saving).sort((one, other) => (rank(one) === rank(other) ? 0 : rank(other) - rank(one)));
}
