/** The tax return to file, in the user's tax country: when it opens, a month before the deadline, then again in the last week. */
import type { Alert } from '../../types';
import type { AlertContext } from '../alertSources';
import { upcomingFilingDeadline, type FilingDeadline } from './filingDeadline';

/** Days before the deadline when it is first mentioned, then repeated as a warning */
const REMINDER_DAYS = 30;
const LAST_DAYS = 7;

const filingAlert = ({ jurisdiction, taxYear, date }: FilingDeadline, step: 'opening' | 'month' | 'last-week', nowIso: string): Alert => {
    const dedupKey = `smart-tax-filing-${jurisdiction}-${taxYear}-${step}`;
    const opening = step === 'opening';
    return {
        id: `alert-${dedupKey}`,
        type: step === 'last-week' ? 'warning' : 'info',
        category: 'fiscal',
        title: `Tax return ${taxYear}`,
        message: opening ? `The online return is open until ${date}.` : `It must be filed online by ${date}.`,
        titleKey: opening ? 'notifications:engine.taxOpeningTitle' : 'notifications:engine.taxFilingTitle',
        messageKey: opening ? 'notifications:engine.taxOpening' : 'notifications:engine.taxFiling',
        params: { year: taxYear, deadline: date },
        date: nowIso,
        read: false,
        dedupKey,
        actionUrl: `/tax/prepare?year=${taxYear}`,
        actionLabelKey: 'tax:deadlines.prepare',
    };
};

export function filingAlerts({ preferences, nowIso }: Pick<AlertContext, 'preferences' | 'nowIso'>): Alert[] {
    const today = nowIso.slice(0, 10);
    const filing = upcomingFilingDeadline(preferences?.fiscalProfile, today);
    if (!filing) return [];
    if (filing.daysLeft <= REMINDER_DAYS) return [filingAlert(filing, filing.daysLeft <= LAST_DAYS ? 'last-week' : 'month', nowIso)];
    return filing.opening && filing.opening <= today ? [filingAlert(filing, 'opening', nowIso)] : [];
}
