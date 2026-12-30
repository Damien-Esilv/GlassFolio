/**
 * What the user has to do by a date (TGLA-404). A country says what follows a change in the family and which of its
 * deadlines deserve a word; gifts and estates bring their own date (`WindfallAdvice.declare.by`). Pure.
 */
import type { Declaration } from '../declaration/declaration';
import { addDays, addMonths } from '../engine/levers';
import type { HouseholdMember, HouseholdYear } from '../household/household';
import type { WindfallView } from '../windfall/windfall';

const DAY_MS = 24 * 3600 * 1000;
/** Days a reminder stays once its date has passed: doing it late is better than not doing it */
const LATE_DAYS = 60;
/** Days something without a deadline stays */
export const OPEN_DAYS = 90;

export type FamilyEvent = 'union' | 'separation' | 'death' | 'birth';

export interface EventRule {
    /** `tax:reminders.items.<key>` */
    key: string;
    /** How long there is to do it, when the law says so */
    within?: { days: number } | { months: number };
    officialUrl: string;
}

/** Something that hangs on a deadline of the calendar and on what the prepared return says. */
export interface ReturnRule {
    key: string;
    /** Deadline of the calendar */
    deadline: string;
    /** Days it is worth saying before that day, and after it */
    before: number;
    after: number;
    applies(declaration: Declaration, facts: { hasNotice: boolean }): boolean;
    amount?(declaration: Declaration): number;
    officialUrl?: string;
}

export interface RemindersSpec {
    events: Partial<Record<FamilyEvent, EventRule>>;
    returns: readonly ReturnRule[];
}

export interface TaxReminder {
    /** The same from one day to the next: what is done is remembered by it */
    id: string;
    /** `tax:reminders.items.<key>.{title, body, notification}` */
    key: string;
    /** Days as YYYY-MM-DD. `who`: whom it is about, when it is not the user alone; people without a name are marked (`peopleInWords`) */
    params: Record<string, string | number>;
    /** Last day to do it */
    by?: string;
    /** Without a last day: when it opens, or changes by itself. It can be to come */
    since?: string;
    late: boolean;
    /** Worth a notification as soon as it is on the list, however far its last day is */
    ahead?: true;
    /** In the country's currency */
    amount?: number;
    /** What doing it can save, once that much time has passed when it takes some */
    saving?: number;
    after?: { count: number; unit: 'months' | 'years' };
    /** What a death costs before that day, then after it, when nothing is done */
    tax?: { before: number; after: number };
    /** Text that says it better than the item's own body */
    body?: { key: string; params?: Record<string, string | number> };
    /** Where in the app it is settled */
    page?: string;
    officialUrl?: string;
}

/** Every key a text is needed for */
export const REMINDER_KEYS = [
    'frUnion', 'frSeparation', 'frDeath', 'frBirth', 'frNoticeArrived', 'ukSeparation', 'ukDeath', 'ukBirth', 'ukRegister', 'ukSecondPayment', 'windfall', 'yearTips',
    'giftForgotten', 'frGiftRenewed', 'frFamilyCashRenewed', 'frGiftAdult', 'frInsuranceAge', 'frInsuranceLate', 'frPensionAge', 'frFamilyCashAge', 'frBusinessGiftAge', 'frUsufructAge', 'frReducedGift', 'frReducedGiftEnds', 'frFamilyCashRaised', 'frFamilyCashRaisedEnds',
    'ukGiftTaper', 'ukYearEnd', 'ukPensionsCount', 'ukPensionAge',
] as const;

export const daysUntil = (day: string, today: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);

/** The changes of a year's household. Children born the same day are one event. */
function eventsOf(year: HouseholdYear, members: readonly HouseholdMember[]): Array<{ event: FamilyEvent; date: string }> {
    // On the parents' return, the declaration is theirs
    if (year.filing === 'attached') return [];
    const births = new Set(year.dependants
        .filter(({ care, childOf }) => (care === 'full' || care === 'shared') && childOf !== 'partner')
        .flatMap(({ memberId }) => members.filter(({ id, relation }) => id === memberId && relation === 'child').flatMap(({ birthDate }) => (birthDate ? [birthDate] : []))));
    return [
        ...(year.unionDate ? [{ event: 'union' as const, date: year.unionDate }] : []),
        ...(year.separationDate ? [{ event: 'separation' as const, date: year.separationDate }] : []),
        ...(year.deathDate ? [{ event: 'death' as const, date: year.deathDate }] : []),
        ...[...births].map(date => ({ event: 'birth' as const, date })),
    ];
}

export function familyReminders(spec: RemindersSpec, years: readonly HouseholdYear[], members: readonly HouseholdMember[], today: string): TaxReminder[] {
    const found = new Map<string, TaxReminder>();
    for (const { event, date } of years.flatMap(year => eventsOf(year, members))) {
        const rule = spec.events[event];
        if (!rule || date > today) continue;
        const by = !rule.within ? undefined : 'days' in rule.within ? addDays(date, rule.within.days) : addMonths(date, rule.within.months);
        if (today > (by ? addDays(by, LATE_DAYS) : addDays(date, OPEN_DAYS))) continue;
        const id = `${rule.key}:${date}`;
        found.set(id, { id, key: rule.key, params: { date }, ...(by ? { by } : {}), late: by !== undefined && by < today, officialUrl: rule.officialUrl });
    }
    return [...found.values()];
}

/** Gifts, estates and sales that have a date to be declared by, until the user says it is done. */
export function windfallReminders(views: readonly WindfallView[], today: string): TaxReminder[] {
    return views.flatMap(({ windfall, advice: { declare, officialUrl } }): TaxReminder[] => {
        if (windfall.declared || !declare?.by || today > addDays(declare.by, LATE_DAYS)) return [];
        return [{
            id: `windfall:${windfall.id}`, key: 'windfall', params: { date: windfall.date }, by: declare.by, late: declare.by < today, amount: windfall.amount,
            body: { key: `tax:windfall.declare.${declare.key}`, params: declare.params }, page: `/tax/prepare?year=${windfall.taxYear}`, officialUrl,
        }];
    });
}

/** Without a date last; the soonest first */
export const sortReminders = (reminders: readonly TaxReminder[]): TaxReminder[] => [...reminders].sort((a, b) => (a.by ?? '9999').localeCompare(b.by ?? '9999') || a.id.localeCompare(b.id));
