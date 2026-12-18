/**
 * Loans read from a bank by the Woob worker (Epic E09 — TGLA-288). A loan already known (same connection and bank id)
 * only gets the bank's capital due and date: the terms the user entered stay. A new one is created from what the
 * bank gives, with estimates where it gives nothing (marked by `syncedRemaining`, which net worth then uses).
 */
import type { Liability, LiabilityKind } from '../../types/liabilities';
import type { WoobLoan } from '../connectors/woobClient';
import { db } from '../db';

const amount = (value: string | null): number | null => {
    if (value === null) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
};

const monthsBetween = (from: string, to: string): number => {
    const [fy, fm] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    return (ty - fy) * 12 + (tm - fm);
};

/** A new loan from the bank's figures, or null when the bank gives no capital at all. */
export function toLiability(loan: WoobLoan, connectionId: string, now: string): Liability | null {
    const remaining = amount(loan.remaining);
    const principal = amount(loan.principal) ?? remaining;
    if (principal === null || principal <= 0) return null;
    const today = now.slice(0, 10);
    const rate = Math.min(30, Math.max(0, amount(loan.rate) ?? 0));
    const startDate = loan.startDate ?? today;
    const fromMaturity = loan.maturityDate ? monthsBetween(startDate, loan.maturityDate) : null;
    const fromLeft = loan.paymentsLeft !== null ? Math.max(0, monthsBetween(startDate, today)) + loan.paymentsLeft : null;
    const duration = Math.min(600, Math.max(1, loan.durationMonths ?? fromMaturity ?? fromLeft ?? 12));
    const insuranceRate = amount(loan.insuranceRate);
    const insuranceAmount = amount(loan.insuranceAmount);
    const kind: LiabilityKind = loan.kind;
    return {
        id: `liab-woob-${connectionId}-${loan.id}`,
        ownerId: 'local',
        name: loan.label,
        kind,
        currency: (loan.currency || 'EUR').toUpperCase(),
        principal,
        annualRate: rate,
        startDate: startDate.slice(0, 10),
        durationMonths: duration,
        share: 1,
        ...(insuranceRate !== null && insuranceRate > 0 ? { insurance: { mode: 'initial' as const, annualRate: insuranceRate } }
            : insuranceAmount !== null && insuranceAmount > 0 ? { insurance: { mode: 'fixed' as const, monthlyAmount: insuranceAmount } } : {}),
        events: [],
        externalId: loan.id,
        connectionId,
        ...(remaining !== null ? { syncedRemaining: remaining, syncedAt: now } : {}),
        createdAt: now,
        updatedAt: now,
    };
}

/** Records the loans of one bank read; returns how many were created and updated. */
export function applyBankLoans(connectionId: string, loans: WoobLoan[], now: string = new Date().toISOString()): { created: number; updated: number } {
    const list = db.getLiabilities();
    let created = 0;
    let updated = 0;
    const next = [...list];
    for (const loan of loans) {
        const index = next.findIndex(item => item.connectionId === connectionId && item.externalId === loan.id);
        const remaining = amount(loan.remaining);
        if (index >= 0) {
            if (remaining !== null) {
                next[index] = { ...next[index], syncedRemaining: remaining, syncedAt: now, updatedAt: now };
                updated += 1;
            }
            continue;
        }
        const fresh = toLiability(loan, connectionId, now);
        if (fresh) {
            next.push(fresh);
            created += 1;
        }
    }
    if (created || updated) db.saveLiabilities(next);
    return { created, updated };
}
