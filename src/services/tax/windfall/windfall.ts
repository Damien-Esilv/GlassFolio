/**
 * Money that comes once: a gift, an estate, a win, the sale of belongings, a loan paid back (Epic E59 — TGLA-390).
 * Hardly any of it is income, but some of it must be declared, by a date. What each country makes of it is in its
 * module; here, the shape they share and how a large, unusual transfer is spotted. Pure functions.
 */
import type { AppAmount } from '../declaration/declaration';
import type { JurisdictionId } from '../jurisdictions/types';
import { holderShare, SELF_ID, type ReturnPeriod } from '../household/household';

export const WINDFALL_KINDS = ['cash_gift', 'goods_gift', 'inheritance', 'life_insurance', 'gambling', 'sale', 'loan_repaid', 'loan_received'] as const;
export type WindfallKind = typeof WINDFALL_KINDS[number];

/** What the person who gives, or who died, is to the one who receives */
export const GIVER_TIES = ['parent', 'grandparent', 'great_grandparent', 'child', 'spouse', 'sibling', 'uncle_aunt', 'relative', 'unrelated'] as const;
export type GiverTie = typeof GIVER_TIES[number];

export const SOLD_GOODS = ['everyday', 'metal', 'precious', 'other'] as const;
export type SoldGoods = typeof SOLD_GOODS[number];

/** What is asked for a kind, when the country's answer depends on it: `tax:windfall.questions.<name>` */
export type WindfallQuestion = 'from' | 'tie' | 'occasion' | 'giverAged' | 'giverHasChildren' | 'lateContributions' | 'professional' | 'goods' | 'interest' | 'deathDate' | 'declared';

export interface Windfall {
    id: string;
    jurisdiction: JurisdictionId;
    /** The one its date falls in */
    taxYear: string;
    /** `ignored`: a transfer the user said is nothing of the kind, so that it is not asked about again */
    kind: WindfallKind | 'ignored';
    /** ISO day the money, or the object, was received */
    date: string;
    /** In the country's currency: the user's part, for an estate */
    amount: number;
    /** Who received it; the user when absent */
    memberId?: string;
    /** First name of who gave it: allowances are counted for each of them */
    from?: string;
    tie?: GiverTie;
    /** A present for a birthday, a wedding, an exam, of a reasonable value */
    occasion?: boolean;
    /** The giver had reached the age that closes the exemption for family gifts */
    giverAged?: boolean;
    /** The uncle or aunt has children: their family gifts are theirs */
    giverHasChildren?: boolean;
    /** Life insurance: contributions paid after the age where the rules change */
    lateContributions?: boolean;
    /** Gambling as an activity of its own, not luck */
    professional?: boolean;
    goods?: SoldGoods;
    /** Interest received on top of the money lent */
    interest?: number;
    deathDate?: string;
    /** The user did what the advice asked for */
    declared?: boolean;
    /** The bank operation it was spotted from */
    operationId?: string;
    updatedAt: string;
}

/** One the user recorded, not a transfer set aside */
export type ReceivedWindfall = Windfall & { kind: WindfallKind };

export interface WindfallNote {
    key: string;
    params?: Record<string, string | number>;
}

/** What to do about it. Texts are `tax:windfall.<verdicts | figures | declare | notes>.<key>`. */
export interface WindfallAdvice {
    verdict: WindfallNote & { tone: 'positive' | 'neutral' | 'warning' };
    /** Gift or estate duty worked out, an estimate */
    duty?: number;
    figures: ReadonlyArray<{ key: string; amount: number }>;
    declare?: WindfallNote & { by?: string };
    notes: readonly WindfallNote[];
    legalRef: string;
    officialUrl: string;
    /** What goes in the income tax return, by concept of its boxes */
    income?: readonly AppAmount[];
}

/** A country's rules on money received once. */
export interface WindfallSpec {
    kinds: readonly WindfallKind[];
    questions(windfall: Pick<Windfall, 'kind' | 'amount' | 'taxYear'> & Partial<Windfall>): readonly WindfallQuestion[];
    /** Ages and other figures the questions name */
    questionParams(taxYear: string): Readonly<Record<string, number>>;
    /** `others`: everything else received, whatever the year: gifts of one person add up over a long time */
    advise(windfall: Windfall, others: readonly Windfall[], birthDates: Readonly<Record<string, string>>): WindfallAdvice;
}

export interface WindfallView {
    windfall: ReceivedWindfall;
    advice: WindfallAdvice;
}

/** Whether a return counts it: received by one of its members (everyone when absent), in the part of the year it covers. */
export const isOnReturn = ({ memberId, date }: Pick<Windfall, 'memberId' | 'date'>, members: readonly string[] | null = null, period?: ReturnPeriod): boolean =>
    (!members || holderShare(memberId ?? SELF_ID, members) > 0) && (!period || (date >= period.start && date <= period.end));

const normalized = (name: string | undefined): string => (name ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

/** The same person giving to the same person. Without a first name, somebody of the same tie may be the same one. */
export function sameGiver(one: Windfall, other: Windfall): boolean {
    if (one.tie !== other.tie || (one.memberId ?? SELF_ID) !== (other.memberId ?? SELF_ID)) return false;
    const [first, second] = [normalized(one.from), normalized(other.from)];
    return !first || !second || first === second;
}

// ---- A transfer worth asking about ----

export interface Inflow {
    id: string;
    /** ISO day */
    date: string;
    amount: number;
    label: string;
    merchantKey: string;
    categoryId: string;
}

/** Under this, a transfer is never asked about; above, only when it stands out from the usual ones */
const LEAST_ASKED = 1_000;
const TIMES_THE_USUAL = 3;
/** From that many payments of one origin in the year, the money is regular */
const REGULAR_FROM = 3;
const MOST_ASKED = 3;
/** Money whose origin is known already */
const EXPLAINED_CATEGORIES: ReadonlySet<string> = new Set(['salary', 'investment_income', 'rental_income']);

/** The usual amount: the middle one, the smaller of the two when there are two */
const usualAmount = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] ?? 0;

/** Large transfers received once, largest first: the app asks where they come from, and never decides. */
export function unusualInflows(inflows: readonly Inflow[], known: ReadonlySet<string>): Inflow[] {
    const byOrigin = new Map<string, number>();
    for (const { merchantKey } of inflows) byOrigin.set(merchantKey, (byOrigin.get(merchantKey) ?? 0) + 1);
    const open = inflows.filter(({ categoryId }) => !EXPLAINED_CATEGORIES.has(categoryId));
    const usual = usualAmount(open.map(({ amount }) => amount));
    return open
        .filter(({ id, amount, merchantKey }) => !known.has(id) && amount >= LEAST_ASKED && (byOrigin.get(merchantKey) ?? 0) < REGULAR_FROM && (open.length < REGULAR_FROM || amount >= usual * TIMES_THE_USUAL))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, MOST_ASKED);
}
