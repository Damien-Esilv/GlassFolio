/**
 * The reminders of the user's tax country (TGLA-404), on the tax page and as notifications. Preparing a return is
 * long: it is only done in the weeks when a reminder may come from it, and never again once that one was sent.
 */
import type { Alert } from '../../../types';
import type { FiscalProfile } from '../../../types/types.backend';
import { delay } from '../../db';
import { appStorage } from '../../storage/appStorage';
import { addDays, addMonths } from '../engine/levers';
import { householdService } from '../household/householdService';
import { getJurisdiction, normalizeFiscalProfile, type JurisdictionId } from '../jurisdictions';
import { windfallService } from '../windfall/windfallService';
import { daysUntil, familyReminders, sortReminders, windfallReminders, type TaxReminder } from './reminders';
import { reminderAlert } from './reminderText';

export const TAX_REMINDERS_STORAGE_KEY = 'glassfolio_tax_reminders';

/** Notifications wait until the date is this close */
const NOTIFY_DAYS = 60;
const LAST_DAYS = 7;
/** The advice of the year is gathered in its last two months */
const CLOSING_MONTHS = 2;
const YEARS_LOOKED_AT = 3;

const WINDFALL_ID = 'windfall:';
const dayOf = (date: Date): string => date.toISOString().slice(0, 10);
const never = (): boolean => false;

/** What the user said was done, with the day they said so */
function readDone(): Record<string, string> {
    try {
        const { done } = JSON.parse(appStorage.getItem(TAX_REMINDERS_STORAGE_KEY) ?? '{}') as { done?: unknown };
        return typeof done === 'object' && done !== null && !Array.isArray(done) ? done as Record<string, string> : {};
    } catch {
        return {};
    }
}

/** The tax year that is running and the ones before it, latest first. */
function recentYears(jurisdiction: JurisdictionId, today: string): string[] {
    const { taxYear } = getJurisdiction(jurisdiction);
    const years = [taxYear.containing(today)];
    while (years.length < YEARS_LOOKED_AT) {
        const start = taxYear.window(years[years.length - 1])?.start;
        if (!start) break;
        years.push(taxYear.containing(addDays(start, -1)));
    }
    return years;
}

/** `skip`: reminders nobody needs worked out again, by id and last day. */
async function gather(profile: FiscalProfile | undefined, today: string, skip: (id: string, by?: string) => boolean): Promise<TaxReminder[]> {
    const { jurisdiction, subdivisionId } = normalizeFiscalProfile(profile);
    if (!jurisdiction) return [];
    const { reminders: spec, calendar, taxYear: years } = getJurisdiction(jurisdiction);
    const done = readDone();
    const wanted = (id: string, by?: string): boolean => !Object.hasOwn(done, id) && !skip(id, by);
    const recent = recentYears(jurisdiction, today);
    const situations = recent.flatMap(year => {
        const situation = householdService.yearOf(jurisdiction, year);
        return situation && !situation.carriedFrom ? [situation] : [];
    });
    const found = [
        ...familyReminders(spec, situations, householdService.members(), today),
        ...recent.flatMap(year => windfallReminders(windfallService.ofYear(jurisdiction, year), today)),
    ];

    for (const year of recent) {
        const days = calendar(year, subdivisionId ?? undefined);
        for (const rule of spec.returns) {
            const date = days.find(({ id }) => id === rule.deadline)?.date;
            const id = `${rule.key}:${year}`;
            const by = rule.before > 0 ? date : undefined;
            if (!date || today < addDays(date, -rule.before) || today > addDays(date, rule.after) || !wanted(id, by)) continue;
            const [{ declarationService }, { noticeService }] = await Promise.all([import('../declaration/declarationService'), import('../notice/noticeService')]);
            const { declaration } = await declarationService.load(year, profile);
            if (!rule.applies(declaration, { hasNotice: noticeService.ofYear(jurisdiction, year) !== undefined })) continue;
            found.push({
                id, key: rule.key, params: { year }, ...(by ? { by } : {}), late: false, page: `/tax/prepare?year=${year}`,
                ...(rule.amount ? { amount: rule.amount(declaration) } : {}), ...(rule.officialUrl ? { officialUrl: rule.officialUrl } : {}),
            });
        }
    }

    const { estateReminders } = await import('../estate/estateReminders');
    found.push(...await estateReminders({ jurisdiction, subdivisionId }, today, wanted));

    const [running] = recent;
    const end = years.window(running)?.end;
    const tipsId = `yearTips:${running}`;
    if (end && today >= addMonths(end, -CLOSING_MONTHS) && wanted(tipsId, end)) {
        const { taxOptimizationService } = await import('../taxOptimizationService');
        const { levers } = await taxOptimizationService.currentTips(profile);
        const count = levers.filter(({ when }) => when?.kind === 'before' && when.date === end).length;
        if (count > 0) found.push({ id: tipsId, key: 'yearTips', params: { count }, by: end, late: false, page: `/tax/optimization?year=${running}` });
    }
    return sortReminders(found.filter(({ id, by }) => wanted(id, by)));
}

export const taxReminderService = {
    /** What is left to do, the soonest first. */
    async list(profile: FiscalProfile | undefined): Promise<TaxReminder[]> {
        await delay(50);
        return gather(profile, dayOf(new Date()), never);
    },

    /** The user did it, or it does not concern them. False when there is no such reminder. */
    async complete(profile: FiscalProfile | undefined, id: string): Promise<boolean> {
        const today = dayOf(new Date());
        if (!(await gather(profile, today, other => other !== id)).some(reminder => reminder.id === id)) return false;
        await delay(50);
        const { jurisdiction } = normalizeFiscalProfile(profile);
        const windfall = jurisdiction && id.startsWith(WINDFALL_ID) ? windfallService.find(jurisdiction, id.slice(WINDFALL_ID.length)) : undefined;
        // A gift remembers it itself: the form that shows it says so too
        if (windfall) return (await windfallService.save({ ...windfall, declared: true })).success;
        appStorage.setItem(TAX_REMINDERS_STORAGE_KEY, JSON.stringify({ version: 1, done: { ...readDone(), [id]: today } }));
        return true;
    },
};

const isLast = (by: string | undefined, today: string): boolean => by !== undefined && daysUntil(by, today) <= LAST_DAYS;
const alertKey = (id: string, by: string | undefined, today: string): string => `tax-reminder-${id}${isLast(by, today) ? '-last' : ''}`;

/** One notification when there is something to do, another in the last week. `sent`: the keys of those already made. */
export async function taxReminderAlerts(profile: FiscalProfile | undefined, sent: ReadonlySet<string>, nowIso: string = new Date().toISOString()): Promise<Alert[]> {
    const today = nowIso.slice(0, 10);
    const { jurisdiction } = normalizeFiscalProfile(profile);
    if (!jurisdiction) return [];
    const { currency } = getJurisdiction(jurisdiction);
    const reminders = await gather(profile, today, (id, by) => sent.has(alertKey(id, by, today)));
    return reminders.filter(({ by, ahead }) => !by || ahead || daysUntil(by, today) <= NOTIFY_DAYS).map((reminder): Alert => {
        const dedupKey = alertKey(reminder.id, reminder.by, today);
        return {
            id: `alert-${dedupKey}`,
            type: isLast(reminder.by, today) ? 'warning' : 'info',
            category: 'fiscal',
            title: 'Tax reminder',
            message: reminder.by ? `Something to do by ${reminder.by}.` : 'Something to do.',
            ...reminderAlert(reminder, currency),
            date: nowIso,
            read: false,
            dedupKey,
            actionUrl: reminder.page ?? '/tax',
            actionLabelKey: 'common:actions.review',
        };
    });
}
