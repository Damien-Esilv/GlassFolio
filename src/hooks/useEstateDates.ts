import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { localDay } from '../services/portfolio/valuationHistory';
import type { EstateSide } from '../services/tax/estate/estate';
import { datesAhead } from '../services/tax/estate/estateReminders';
import type { EstateCase } from '../services/tax/estate/estateService';
import { heirName } from '../services/tax/estate/estateWords';
import { getJurisdiction } from '../services/tax/jurisdictions';
import type { TaxReminder } from '../services/tax/reminders/reminders';
import { reminderText, type ReminderText } from '../services/tax/reminders/reminderText';

/** What the years to come change for a file, the soonest first, with its words (Epic E60 — TGLA-442). */
export function useEstateDates(item: EstateCase, side: EstateSide): Array<{ date: TaxReminder; text: ReminderText }> {
    const { t, i18n } = useTranslation();
    const { language } = i18n;
    return useMemo(() => {
        const say = (key: string, params?: Record<string, unknown>): string => t(key, params ?? {});
        const { currency } = getJurisdiction(item.file.jurisdiction);
        return datesAhead(item, side, localDay(), id => heirName(item, side, id, say)).map(date => ({ date, text: reminderText(date, say, language, currency) }));
    }, [item, side, t, language]);
}
