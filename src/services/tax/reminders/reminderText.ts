/** The words of a reminder (TGLA-404, TGLA-442): the same on the page, for the assistant and in the notifications. */
import type { Alert } from '../../../types';
import { peopleInWords } from '../../../utils/alertText';
import { formatLocalizedDay } from '../../../utils/date';
import { localDay } from '../../portfolio/valuationHistory';
import { reportText, type ReportTranslate } from '../export/reportText';
import type { TaxReminder } from './reminders';

export interface ReminderText {
    title: string;
    body: string;
    /** « By 31 July 2026 », « Since 1 June 2026 » */
    due?: string;
    amount?: string;
    /** What doing it can save, then what a death costs when nothing is done */
    worth: string[];
}

/** Said of someone else than the user alone, the title ends with their name. */
const titleKey = ({ key, params }: TaxReminder): string => (params.who ? 'tax:reminders.named' : `tax:reminders.items.${key}.title`);

export function reminderText(reminder: TaxReminder, t: ReportTranslate, language: string, currency: string): ReminderText {
    const { key, params, body, by, since, late, amount, saving, after, tax } = reminder;
    const text = reportText(t, language, currency, { wholeAmounts: true });
    const day = (value: string): string => formatLocalizedDay(value, language, 'long');
    // `count` stays a number: the plural depends on it
    const own = { ...peopleInWords(text.params(params), t), ...(typeof params.count === 'number' ? { count: params.count } : {}), ...(params.who ? { item: key } : {}) };
    const due = by ? t(late ? 'tax:reminders.late' : 'tax:reminders.by', { date: day(by) }) : since && t(since > localDay() ? 'tax:reminders.from' : 'tax:reminders.since', { date: day(since) });
    return {
        title: t(titleKey(reminder), own),
        body: body ? t(body.key, text.params(body.params)) : t(`tax:reminders.items.${key}.body`, own),
        ...(due ? { due } : {}),
        ...(amount !== undefined ? { amount: text.money(amount) } : {}),
        worth: [
            ...(saving === undefined ? [] : [t(after ? `tax:reminders.worth.savingAfter.${after.unit}` : 'tax:reminders.worth.saving', { saving: text.money(saving), ...(after ? { count: after.count } : {}) })]),
            ...(tax ? [t('tax:reminders.worth.tax', { before: text.money(tax.before), after: text.money(tax.after) })] : []),
        ],
    };
}

/** What a notification says of it: raw figures and days, put into words when it is read (`alertText`). */
export function reminderAlert(reminder: TaxReminder, currency: string): Required<Pick<Alert, 'titleKey' | 'messageKey' | 'params'>> {
    const { key, params, by, saving, tax } = reminder;
    return {
        titleKey: titleKey(reminder),
        messageKey: saving !== undefined ? 'tax:reminders.notified.saving' : tax ? 'tax:reminders.notified.tax' : `tax:reminders.items.${key}.notification`,
        params: { ...params, ...(by ? { deadline: by } : {}), ...(reminder.ahead ? { item: key, currency, ...(saving === undefined ? {} : { saving }), ...tax } : {}) },
    };
}
