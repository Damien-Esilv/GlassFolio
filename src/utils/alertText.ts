import type { TFunction } from 'i18next';
import i18n from 'i18next';
import type { Alert } from '../types';
import { formatLocalizedDay } from './date';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Title and message of an alert in the user's language (engine alerts carry i18n keys, and days as YYYY-MM-DD) */
export function alertText(alert: Alert, t: TFunction): { title: string; message: string } {
    const params = Object.fromEntries(Object.entries(alert.params ?? {}).map(([key, value]) =>
        [key, typeof value === 'string' && ISO_DAY.test(value) ? formatLocalizedDay(value, i18n.language, 'long') : value]));
    return {
        title: alert.titleKey ? t(alert.titleKey, params) : alert.title,
        message: alert.messageKey ? t(alert.messageKey, params) : alert.message,
    };
}
