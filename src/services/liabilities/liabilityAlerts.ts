/**
 * Rate watch notification (Epic E09 — TGLA-037, TGLA-300): when renegotiating a loan would pay off at the
 * market rate, one notification per loan and per market figure. Closed or read, it does not come back until the
 * ECB publishes a new rate (the key carries the rate's month), like the other notifications of the engine.
 */
import type { Alert } from '../../types';
import { db } from '../db';
import { renegotiationAdvice } from './rateWatch';

export const renegotiationKey = (loanId: string, period: string): string => `liability-renegotiation-${loanId}-${period}`;

export function liabilityAlertCandidates(nowIso: string = new Date().toISOString()): Alert[] {
    const market = db.getLiabilitySettings().marketRate;
    if (!market) return [];
    const on = nowIso.slice(0, 10);
    const alerts: Alert[] = [];
    for (const loan of db.getLiabilities()) {
        const advice = renegotiationAdvice(loan, market, on);
        if (!advice.worthwhile) continue;
        const gain = Math.round(advice.netGain);
        alerts.push({
            id: `liab-${renegotiationKey(loan.id, market.period)}`,
            type: 'info',
            category: 'portfolio',
            title: 'Renegotiation worth a look',
            message: `${loan.name}: about ${gain} ${loan.currency} saved at ${market.value.toFixed(2)} %, net of costs.`,
            titleKey: 'notifications:engine.renegotiationTitle',
            messageKey: 'notifications:engine.renegotiation',
            params: { loan: loan.name, gain, currency: loan.currency, rate: market.value.toFixed(2) },
            date: nowIso,
            read: false,
            dedupKey: renegotiationKey(loan.id, market.period),
            actionUrl: '/liabilities',
            actionLabelKey: 'common:actions.review',
        });
    }
    return alerts;
}
