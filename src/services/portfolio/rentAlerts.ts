/**
 * Notification of a rent that did not come (Epic E57): once per property and month, for the last month without an
 * answer, and only where a rent was recognised before, so an account that is not connected never raises a false alarm.
 */
import type { Alert } from '../../types';
import { rentService } from './rentService';

export async function rentAlertCandidates(nowIso: string = new Date().toISOString()): Promise<Alert[]> {
    if (!rentService.hasAny()) return [];
    return (await rentService.months(nowIso.slice(0, 10))).flatMap(({ instrumentId, name, currency, months }): Alert[] => {
        const missing = months.filter(({ status }) => status === 'missing').pop();
        if (!missing || !months.some(({ received }) => received > 0)) return [];
        const dedupKey = `rent-missing-${instrumentId}-${missing.month}`;
        return [{
            id: `rent-${dedupKey}`,
            type: 'warning',
            category: 'cashflow',
            title: 'Rent not received',
            message: `${name}: ${missing.expected.toFixed(2)} ${currency} was due on ${missing.dueDate}.`,
            titleKey: 'notifications:engine.rentMissingTitle',
            messageKey: 'notifications:engine.rentMissing',
            params: { property: name, amount: missing.expected.toFixed(2), currency, deadline: missing.dueDate },
            date: nowIso,
            read: false,
            dedupKey,
            actionUrl: '/cashflow/rents',
            actionLabelKey: 'common:actions.review',
        }];
    });
}
