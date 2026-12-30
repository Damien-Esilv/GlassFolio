/**
 * Legal ways to pay less tax (Epic E55 — TGLA-364): what each jurisdiction allows, and which of these levers fit the
 * user's own figures this year. A lever never changes the report: it says what could be done, how, and what it
 * would save when that can be computed. Texts live under `tax:levers.<id>` (title, text, how); every amount and rate
 * in `params` comes from the registry or from the user's data.
 */
import type { PropertyKind, ScpiHolding } from '../../../types/assetDetails';
import { isInForce } from '../estate/estate';
import type { EstateSaving } from '../estate/estateSavings';
import type { HouseholdYear } from '../household/household';
import type { PersonEarnedIncome } from './earnedIncome';
import type { TaxReport } from './report';
import type { TaxAssetClass } from './transactions';

export const LEVER_CATEGORIES = [
    'regime', 'losses', 'wrappers', 'income', 'retirement', 'property', 'crypto', 'movables', 'household', 'estate', 'compliance',
] as const;
export type LeverCategory = typeof LEVER_CATEGORIES[number];

/** act: something to do now with the user's figures · check: worth a look · info: how the law works */
export type LeverStatus = 'act' | 'check' | 'info';

/** What a lever is about: it concerns the user when they hold one of these (TGLA-364) */
export interface LeverConcerns {
    /** Tax nature of positions held (securities, crypto, movable, realEstate, cash) */
    taxClasses?: readonly TaxAssetClass[];
    /** Kinds of property held (rental, main_residence, scpi…) */
    propertyTypes?: readonly string[];
    /** Account wrappers held (PEA, ASSURANCE_VIE, PER, ISA, SIPP…) */
    wrappers?: readonly string[];
    /** The year's earned income is known: levers on the tax band */
    earnedIncome?: boolean;
}

/** What the user holds, so the page can tell the levers that concern them from the ones to discover */
export interface LeverHoldings {
    taxClasses: readonly TaxAssetClass[];
    propertyTypes: readonly string[];
    wrappers: readonly string[];
    earnedIncome: boolean;
}

/**
 * personal: something to do or check this year · holdings: rules that apply to what the user holds · inPlace: what the
 * user already uses · discover: the rest of the catalogue
 */
export const LEVER_GROUPS = ['personal', 'holdings', 'inPlace', 'discover'] as const;
export type LeverGroup = typeof LEVER_GROUPS[number];

export interface LeverDate {
    kind: 'before' | 'from';
    /** YYYY-MM-DD */
    date: string;
}

export interface TaxLever {
    id: string;
    category: LeverCategory;
    status: LeverStatus;
    params?: Record<string, string | number>;
    /** Text about the user's own figures to show whatever the status; `detail` otherwise, when there is something to do */
    detailKey?: string;
    /** Tax that could be saved, in the report's currency, when it can be computed */
    saving?: number;
    legalRef?: string;
    officialUrl?: string;
    /** A simulator on the page goes with this lever */
    simulator?: 'rental';
    /** Page of the app that works it out with the user's figures */
    page?: string;
    /** What the lever is about; none: it concerns no holding in particular */
    concerns?: LeverConcerns;
    /** The user already uses it (an account open, a clock running): nothing to do but follow the dates */
    inPlace?: boolean;
    /** The day it hangs on (TGLA-402): the last one to act, or the first one worth waiting for */
    when?: LeverDate;
}

/** A position held today, valued in the report's currency */
export interface LeverPosition {
    symbol: string;
    accountId: string;
    /** Wrapper of its account (CTO, PEA, ISA, GIA…); empty when unknown */
    wrapper: string;
    taxClass: TaxAssetClass;
    value: number;
    unrealized: number;
}

/** An account and the money paid into it, in the report's currency */
export interface LeverAccount {
    id: string;
    wrapper: string;
    openedAt?: string;
    /** Deposits within the report's tax year */
    paidInThisYear: number;
    /** Deposits since the account was opened */
    paidInTotal: number;
}

/** A property held, with what is left to pay on the loans linked to it; amounts for the user's share. */
export interface LeverProperty {
    kind: PropertyKind;
    value: number;
    debt: number;
    /** SCPI parts only */
    holding?: ScpiHolding;
}

/** What the household would leave today (TGLA-435) */
export interface LeverEstate {
    /** Tax of every death, for a couple */
    tax: number;
    /** Each way to pay less counted alone, the most useful first */
    savings: readonly EstateSaving[];
}

export interface LeverContext {
    report: TaxReport;
    profile: object;
    /** Region, nation… of the profile */
    subdivisionId?: string | null;
    /** Today, YYYY-MM-DD */
    today: string;
    /** The report's tax year has not ended: what is done before its end still counts */
    yearOpen: boolean;
    /** Last day of the report's tax year, YYYY-MM-DD */
    yearEnd: string;
    positions: readonly LeverPosition[];
    accounts: readonly LeverAccount[];
    properties?: readonly LeverProperty[];
    /** The user's household that year, when it is filled in */
    household?: HouseholdYear | null;
    /** Earned income of the year so far, person by person, and their dates of birth */
    people?: readonly PersonEarnedIncome[];
    birthDates?: Readonly<Record<string, string>>;
    /** Absent for a year that is over, and for someone else's return */
    estate?: LeverEstate | null;
}

/** Levers to act on first, then the largest saving, then the rest in their catalogue order. */
export function sortLevers(levers: readonly TaxLever[]): TaxLever[] {
    const rank: Record<LeverStatus, number> = { act: 0, check: 1, info: 2 };
    return levers
        .map((lever, index) => ({ lever, index }))
        .sort((left, right) => rank[left.lever.status] - rank[right.lever.status]
            || (right.lever.saving ?? 0) - (left.lever.saving ?? 0)
            || left.index - right.index)
        .map(item => item.lever);
}

/** What has a date and concerns the user: the nearest first, then the largest saving */
export function datedLevers(levers: readonly TaxLever[]): TaxLever[] {
    return levers
        .filter(lever => lever.when && lever.status !== 'info')
        .sort((left, right) => (left.when?.date ?? '').localeCompare(right.when?.date ?? '') || (right.saving ?? 0) - (left.saving ?? 0));
}

/** The lever is about something the user holds */
export function leverConcernsHoldings(lever: TaxLever, holdings: LeverHoldings): boolean {
    const concerns = lever.concerns;
    if (!concerns) return false;
    return Boolean(concerns.taxClasses?.some(item => holdings.taxClasses.includes(item)))
        || Boolean(concerns.propertyTypes?.some(item => holdings.propertyTypes.includes(item)))
        || Boolean(concerns.wrappers?.some(item => holdings.wrappers.includes(item)))
        || (concerns.earnedIncome === true && holdings.earnedIncome);
}

/** The four groups of the page, each in the order of `levers` (already sorted) */
export function groupLevers(levers: readonly TaxLever[], holdings: LeverHoldings): Record<LeverGroup, TaxLever[]> {
    const groups: Record<LeverGroup, TaxLever[]> = { personal: [], holdings: [], inPlace: [], discover: [] };
    for (const lever of levers) {
        if (lever.status !== 'info') groups.personal.push(lever);
        else if (lever.inPlace) groups.inPlace.push(lever);
        else if (leverConcernsHoldings(lever, holdings)) groups.holdings.push(lever);
        else groups.discover.push(lever);
    }
    return groups;
}

/** A figure of the report, by section (or the summary) and key; 0 when absent */
export function reportFigure(report: TaxReport, key: string, sectionId?: string): number {
    const figures = sectionId ? report.sections.find(section => section.id === sectionId)?.figures : report.summary.figures;
    return figures?.find(figure => figure.key === key)?.amount ?? 0;
}

/** Same day `months` later, the last of the month when it has no such day */
export function addMonths(day: string, months: number): string {
    const [year, month, date] = day.slice(0, 10).split('-').map(Number);
    const target = new Date(Date.UTC(year, month - 1 + months, date));
    if (target.getUTCDate() !== date) target.setUTCDate(0);
    return target.toISOString().slice(0, 10);
}

/** Same day `years` later (29 February falls back to 28) */
export const addYears = (day: string, years: number): string => addMonths(day, years * 12);

/** `days` later, or earlier */
export const addDays = (day: string, days: number): string => new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + days * 24 * 3600 * 1000).toISOString().slice(0, 10);
export const dayAfter = (day: string): string => addDays(day, 1);

/** Months before the end of the tax year when it is worth asking whether to sell now or in the next one */
const CLOSING_MONTHS = 2;
/** Months ahead of a plan's maturity when waiting for it is worth a word */
const MATURING_MONTHS = 12;

/** The text that gives the user's own figures, for a card and for the assistant; none when nothing was worked out. */
export function leverDetail({ id, status, detailKey }: TaxLever, exists: (key: string) => boolean): string | undefined {
    const key = `tax:levers.${id}.${detailKey ?? 'detail'}`;
    return (detailKey || status !== 'info') && exists(key) ? key : undefined;
}

/** Where the ways to pay less on an estate are compared */
export const ESTATE_SAVINGS_PAGE = '/tax/estate?step=savings';

/** What the estate would cost, and the most one choice can save now. It is never the lever's `saving`: that one is the tax of the year. */
export function estateAdvice({ estate, today }: LeverContext): Pick<TaxLever, 'category' | 'status' | 'detailKey' | 'page'> & { params: Record<string, number> } {
    const tax = estate?.tax ?? 0;
    const saving = estate?.savings.find(way => isInForce(way, today))?.tax?.saving ?? 0;
    return {
        category: 'estate', status: tax > 0 ? 'check' : 'info', page: ESTATE_SAVINGS_PAGE, params: { tax, saving },
        ...(estate ? { detailKey: tax <= 0 ? 'none' : saving > 0 ? 'detail' : 'taxOnly' } : {}),
    };
}

export const yearIsClosing = ({ yearOpen, today, yearEnd }: LeverContext): boolean => yearOpen && today >= addMonths(yearEnd, -CLOSING_MONTHS);
export const maturesSoon = (date: string, today: string): boolean => date > today && date <= addMonths(today, MATURING_MONTHS);
/** `useful`: there is something to do before the tax year ends */
export const beforeYearEnd = ({ yearOpen, yearEnd }: LeverContext, useful: boolean): Pick<TaxLever, 'when'> => (yearOpen && useful ? { when: { kind: 'before', date: yearEnd } } : {});
