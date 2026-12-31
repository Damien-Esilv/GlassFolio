import type { TFunction } from 'i18next';
import i18n from 'i18next';
import { TEXT_GROUPS, type TextGroup } from '../config/textGroups';
import type { Alert } from '../types';
import { formatShortCurrency } from './currency';
import { formatLocalizedDay } from './date';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Params that are money when the alert names a currency; some were stored as text, with two decimals */
const MONEY_PARAMS: ReadonlySet<string> = new Set(['amount', 'gain', 'limit', 'spent', 'target', 'saving', 'before', 'after']);
/** Params that name people */
const PEOPLE_PARAMS = ['who', 'name'] as const;

/** Someone without a name of their own is written `@you`, `@partner` or `@someone`, and told in the reader's language. */
export function peopleInWords<T extends Record<string, string | number>>(params: T, t: (key: string) => string): T {
    const named = PEOPLE_PARAMS.flatMap(param => (typeof params[param] === 'string' ? [[param, params[param].replace(/@(you|partner|someone)\b/g, (_mark, who: string) => t(`common:people.${who}`))]] : []));
    return { ...params, ...Object.fromEntries(named) };
}

function readable(name: string, value: string | number, currency: string | number | undefined): string | number {
    if (typeof value === 'string' && ISO_DAY.test(value)) return formatLocalizedDay(value, i18n.language, 'long');
    if (!currency || !MONEY_PARAMS.has(name) || !Number.isFinite(Number(value))) return value;
    return formatShortCurrency(Number(value), String(currency), i18n.language);
}

/** The texts to bring before these alerts are shown: their keys are stored with them, those of an older version included. */
export function alertTextGroups(alerts: readonly Pick<Alert, 'titleKey' | 'messageKey' | 'actionLabelKey'>[]): TextGroup[] {
    const named = new Set(alerts.flatMap(({ titleKey, messageKey, actionLabelKey }) => [titleKey, messageKey, actionLabelKey]).map(key => key?.split(':')[0]));
    return TEXT_GROUPS.filter(group => named.has(group));
}

/**
 * Title and message of an alert in the user's language: engine alerts carry i18n keys, days as YYYY-MM-DD and raw amounts.
 * Without its texts (offline), an alert says what is stored in it.
 */
export function alertText(alert: Alert, t: TFunction): { title: string; message: string } {
    const params = peopleInWords(Object.fromEntries(Object.entries(alert.params ?? {}).map(([key, value]) => [key, readable(key, value, alert.params?.currency)])), t);
    return {
        title: alert.titleKey ? t(alert.titleKey, { ...params, defaultValue: alert.title }) : alert.title,
        message: alert.messageKey ? t(alert.messageKey, { ...params, defaultValue: alert.message }) : alert.message,
    };
}
