/** The next tax return to file online, from the calendar of the user's tax country (Epic E55 — TGLA-352). */
import type { FiscalProfile } from '../../types/types.backend';
import { getJurisdiction, normalizeFiscalProfile, type JurisdictionId } from './jurisdictions';

const DAY_MS = 24 * 3600 * 1000;
const dayMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);

export interface FilingDeadline {
    jurisdiction: JurisdictionId;
    /** The year to declare: the last complete one */
    taxYear: string;
    /** YYYY-MM-DD */
    date: string;
    daysLeft: number;
    /** YYYY-MM-DD: when the online return opens, where the country has such a day */
    opening?: string;
}

/** Null without a tax country, and between a deadline and the end of the next tax year. */
export function upcomingFilingDeadline(profile: FiscalProfile | undefined, today: string): FilingDeadline | null {
    const { jurisdiction, subdivisionId } = normalizeFiscalProfile(profile);
    if (!jurisdiction) return null;
    const { taxYear: years, calendar } = getJurisdiction(jurisdiction);
    const running = years.window(years.containing(today));
    if (!running) return null;
    const taxYear = years.containing(new Date(dayMs(running.start) - DAY_MS).toISOString().slice(0, 10));
    const days = calendar(taxYear, subdivisionId ?? undefined);
    const date = days.find(({ id }) => id === 'online')?.date;
    const opening = days.find(({ id }) => id === 'opening')?.date;
    if (!date || date < today) return null;
    return { jurisdiction, taxYear, date, daysLeft: Math.round((dayMs(date) - dayMs(today)) / DAY_MS), ...(opening ? { opening } : {}) };
}
