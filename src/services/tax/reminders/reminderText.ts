/** The words of a reminder, the same on the page and for the assistant (TGLA-404). */
import { formatLocalizedDay } from '../../../utils/date';
import { ISO_DAY, reportText, type ReportTranslate } from '../export/reportText';
import type { TaxReminder } from './reminders';

export interface ReminderText {
    title: string;
    body: string;
    /** « By 31 July 2026 » */
    due?: string;
    amount?: string;
}

export function reminderText({ key, params, body, by, late, amount }: TaxReminder, t: ReportTranslate, language: string, currency: string): ReminderText {
    const text = reportText(t, language, currency, { wholeAmounts: true });
    const day = (value: string): string => formatLocalizedDay(value, language, 'long');
    // `count` stays a number: the plural depends on it
    const own = Object.fromEntries(Object.entries(params).map(([name, value]) => [name, typeof value === 'string' && ISO_DAY.test(value) ? day(value) : value]));
    return {
        title: t(`tax:reminders.items.${key}.title`, own),
        body: body ? t(body.key, text.params(body.params)) : t(`tax:reminders.items.${key}.body`, own),
        ...(by ? { due: t(late ? 'tax:reminders.late' : 'tax:reminders.by', { date: day(by) }) } : {}),
        ...(amount !== undefined ? { amount: text.money(amount) } : {}),
    };
}
