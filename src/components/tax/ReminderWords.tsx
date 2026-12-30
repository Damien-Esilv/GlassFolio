/** What a date to remember says (TGLA-404, TGLA-442): what it is about, what it is worth, and by when or from when. */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { localDay } from '../../services/portfolio/valuationHistory';
import { addYears } from '../../services/tax/engine/levers';
import type { TaxReminder } from '../../services/tax/reminders/reminders';
import type { ReminderText } from '../../services/tax/reminders/reminderText';
import { OfficialLink } from './prepare/shared';

/** `children`: other ways on, before the official page */
export const ReminderWords: React.FC<{ reminder: Pick<TaxReminder, 'late' | 'by' | 'officialUrl'>; text: ReminderText; children?: React.ReactNode }> = ({ reminder: { late, by, officialUrl }, text: { title, body, due, amount, worth }, children }) => {
    const { t } = useTranslation();
    return (
        <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium text-primary">{title}{amount && <span className="tabular-nums"> · {amount}</span>}</p>
            <p className="text-xs leading-relaxed text-secondary">{body}</p>
            {worth.map(said => <p key={said} className="text-xs font-medium tabular-nums text-primary">{said}</p>)}
            {due && <p className={`text-xs font-medium ${late ? 'text-error' : by && by <= addYears(localDay(), 1) ? 'text-warning' : 'text-secondary'}`}>{due}</p>}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
                {children}
                {officialUrl && <OfficialLink href={officialUrl}>{t('tax:reminders.official')}</OfficialLink>}
            </div>
        </div>
    );
};
