/**
 * « What if… » (TGLA-400): the return of a year prepared again as if something had already happened, a union, a child,
 * a payment into a retirement plan, and set beside today's. The neutral shapes: each country says what it can work out
 * and what its rules make of it. Nothing supposed is ever saved.
 */
import type { Declaration } from '../declaration/declaration';
import type { EarnedIncomeEntry, EarnedIncomeYear } from '../engine/earnedIncome';
import type { HouseholdMember, HouseholdYear } from '../household/household';

export const WHAT_IF_KINDS = ['union', 'child', 'retirement'] as const;
export type WhatIfKind = typeof WHAT_IF_KINDS[number];

export type WhatIfRequest =
    /** `partnerIncome`: their income of a year, not needed when the app already knows it */
    | { kind: 'union'; partnerIncome?: number }
    | { kind: 'child'; children: number }
    /** `payment`: what leaves the user's account */
    | { kind: 'retirement'; payment: number };

/** What a year is prepared with instead of what is saved. */
export interface Supposition {
    household?: HouseholdYear;
    /** People the household needs, besides those already entered */
    members?: readonly HouseholdMember[];
    /** Income added to the year's */
    income?: readonly EarnedIncomeEntry[];
    /** Amounts typed on the user's return, by concept */
    amounts?: Readonly<Record<string, number>>;
}

/** The returns of a year, prepared. */
export interface WhatIfYear {
    /** The user's */
    declaration: Declaration;
    returns: ReadonlyArray<{ id: string; total: number }>;
    /** All of them together */
    total: number;
}

export interface WhatIfContext {
    taxYear: string;
    subdivisionId?: string | null;
    household: HouseholdYear;
    members: readonly HouseholdMember[];
    birthDates: Readonly<Record<string, string>>;
    /** The user's own income of the year */
    earned: EarnedIncomeYear;
    /** The partner of the year, or the one supposed */
    partner: { id: string; members: readonly HouseholdMember[]; income: readonly EarnedIncomeEntry[]; total?: number };
    today: WhatIfYear;
    suppose(supposition: Supposition): Promise<WhatIfYear>;
}

/** Something to know about the result: `tax:whatIf.facts.<key>`. */
export interface WhatIfFact {
    key: string;
    params?: Record<string, number | string>;
    tone?: 'info' | 'warning';
}

export interface WhatIfOutcome {
    /** Tax of everyone concerned, as things are and as supposed */
    before: number;
    after: number;
    /** Money that comes besides the tax: a benefit, what the provider adds to a pension */
    received?: number;
    facts: WhatIfFact[];
    officialUrl?: string;
}

/** Why nothing can be worked out: `tax:whatIf.blocked.<reason>`. */
export type WhatIfBlock = 'noCountry' | 'invalid' | 'incomeMissing' | 'householdMissing' | 'partnerIncomeMissing' | 'alreadyUnited' | 'attached' | 'yearOfDeath';

export type WhatIfResult =
    | { status: 'blocked'; reason: WhatIfBlock }
    /** `gain`: what the user is better off by over a year; negative, what it costs them */
    | ({ status: 'done'; kind: WhatIfKind; taxYear: string; currency: 'EUR' | 'GBP'; gain: number } & WhatIfOutcome);

/** What a jurisdiction can work out. */
export interface WhatIfSpec {
    /** In the order shown */
    kinds: readonly WhatIfKind[];
    /** The household changes the tax, so it has to be known before one more person joins it */
    needsHousehold: boolean;
    run(request: WhatIfRequest, context: WhatIfContext): Promise<WhatIfOutcome>;
}

export const amountOf = ({ declaration }: WhatIfYear, concept: string): number => declaration.amounts.find(item => item.concept === concept)?.amount ?? 0;

/** Children supposed, with the ids of nobody. */
export const supposedChildren = (count: number): HouseholdMember[] => Array.from({ length: count }, (_, index) => ({ id: `supposed-child-${index + 1}`, relation: 'child', name: '' }));
