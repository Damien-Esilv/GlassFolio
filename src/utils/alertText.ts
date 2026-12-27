import type { TFunction } from 'i18next';
import i18n from 'i18next';
import type { Alert } from '../types';
import { formatShortCurrency } from './currency';
import { formatLocalizedDay } from './date';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Params that are money when the alert names a currency; some were stored as text, with two decimals */
const MONEY_PARAMS: ReadonlySet<string> = new Set(['amount', 'gain', 'limit', 'spent', 'target']);

function readable(name: string, value: string | number, currency: string | number | undefined): string | number {
    if (typeof value === 'string' && ISO_DAY.test(value)) return formatLocalizedDay(value, i18n.language, 'long');
    if (!currency || !MONEY_PARAMS.has(name) || !Number.isFinite(Number(value))) return value;
    return formatShortCurrency(Number(value), String(currency), i18n.language);
}

/** Title and message of an alert in the user's language: engine alerts carry i18n keys, days as YYYY-MM-DD and raw amounts */
export function alertText(alert: Alert, t: TFunction): { title: string; message: string } {
    const params = Object.fromEntries(Object.entries(alert.params ?? {}).map(([key, value]) => [key, readable(key, value, alert.params?.currency)]));
    return {
        title: alert.titleKey ? t(alert.titleKey, params) : alert.title,
        message: alert.messageKey ? t(alert.messageKey, params) : alert.message,
    };
}
