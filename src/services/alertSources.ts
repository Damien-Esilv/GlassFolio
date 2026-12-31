/**
 * What can raise an alert outside the portfolio, the goals and the quests (TGLA-445). Each source brings its own code when
 * the alerts are worked out, once the data is on the screen: the start of the app never downloads the taxes or the loans
 * for them. A new source is one entry here.
 */
import { taxCountryOf } from '../constants/taxCountries';
import type { Alert, NotificationCategory, UserPreferences } from '../types/domain';
import { loadAhead } from './storage/chunkReload';

export interface AlertContext {
    preferences?: UserPreferences;
    baseCurrency: string;
    nowIso: string;
    /** Deduplication keys of the alerts already made */
    sent: ReadonlySet<string>;
}

type AlertMaker = (context: AlertContext) => Alert[] | Promise<Alert[]>;

export interface AlertSource {
    id: string;
    category: NotificationCategory;
    /** Answers false when the user has nothing of the kind: its code stays on the server */
    applies?: (context: AlertContext) => boolean;
    load: () => Promise<AlertMaker>;
}

const hasTaxCountry = ({ preferences }: AlertContext): boolean => taxCountryOf(preferences?.fiscalProfile) !== null;

/** In the order in which their alerts are listed. */
export const ALERT_SOURCES: readonly AlertSource[] = [
    {
        id: 'tax-return',
        category: 'fiscal',
        applies: hasTaxCountry,
        load: async () => (await import('./tax/filingAlerts')).filingAlerts,
    },
    {
        // A change in the family to report, a gift to declare, the notice that arrived, advice that ends with the year (TGLA-404)
        id: 'tax-reminders',
        category: 'fiscal',
        applies: hasTaxCountry,
        load: async () => {
            const { taxReminderAlerts } = await import('./tax/reminders/reminderService');
            return ({ preferences, sent, nowIso }) => taxReminderAlerts(preferences?.fiscalProfile, sent, nowIso);
        },
    },
    {
        // Assets valued by hand or estimated, and jewellery stones without a value (E34, TGLA-282)
        id: 'valuations',
        category: 'portfolio',
        load: async () => {
            const { revaluationAlertCandidates } = await import('./portfolio/revaluationReminders');
            return ({ nowIso }) => revaluationAlertCandidates(nowIso);
        },
    },
    {
        // Budgets over their cap, new subscriptions, price rises (Epic E52)
        id: 'cashflow',
        category: 'cashflow',
        load: async () => {
            const { cashflowAlertCandidates } = await import('./cashflow/cashflowAlerts');
            return ({ baseCurrency, nowIso }) => cashflowAlertCandidates(baseCurrency, nowIso);
        },
    },
    {
        // Rents that did not come (Epic E57)
        id: 'rents',
        category: 'cashflow',
        load: async () => {
            const { rentAlertCandidates } = await import('./portfolio/rentAlerts');
            return ({ nowIso }) => rentAlertCandidates(nowIso);
        },
    },
    {
        // Renegotiation worth a look at the market rate (Epic E09)
        id: 'loans',
        category: 'portfolio',
        load: async () => {
            const { liabilityAlertCandidates } = await import('./liabilities/liabilityAlerts');
            return ({ nowIso }) => liabilityAlertCandidates(nowIso);
        },
    },
];

/** What every source has to say now. One that cannot be downloaded or worked out never holds back the others. */
export async function alertsFromSources(
    context: AlertContext,
    isCategoryOn: (category: NotificationCategory) => boolean,
    sources: readonly AlertSource[] = ALERT_SOURCES
): Promise<Alert[]> {
    const wanted = sources.filter(({ category, applies }) => isCategoryOn(category) && (applies?.(context) ?? true));
    // Downloaded together, worked out one after the other: the page stays free between two of them
    const makers = wanted.map(({ load }) => loadAhead(load).catch((): AlertMaker => () => []));
    const found: Alert[] = [];
    for (const maker of makers) {
        try {
            found.push(...await (await maker)(context));
        } catch {
            // The others go on
        }
    }
    return found;
}
