import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
    annualPercentageRate,
    buildSchedule,
    earlyRepaymentPenalty,
    monthlyPayment,
    paymentDate,
    remainingAt,
} from '../../../../src/services/liabilities/amortization';
import type { Liability } from '../../../../src/types/liabilities';

const loan = (overrides: Partial<Liability> = {}): Liability => ({
    id: 'l1', ownerId: 'u', name: 'Home', kind: 'amortizing', currency: 'EUR', principal: 200000, annualRate: 3,
    startDate: '2025-01-15', durationMonths: 240, share: 1, events: [], createdAt: '', updatedAt: '', ...overrides,
});

describe('amortization engine (TGLA-035)', () => {
    it('matches the known payment of 200 000 at 3 % over 20 years', () => {
        expect(monthlyPayment(200000, 3, 240)).toBe(1109.2);
        const schedule = buildSchedule(loan());
        expect(schedule.rows).toHaveLength(240);
        expect(schedule.rows[0]).toMatchObject({ payment: 1109.2, interest: 500, principal: 609.2, remaining: 199390.8 });
        expect(schedule.rows[239].remaining).toBe(0);
        expect(Math.abs(schedule.totalInterest - 66207.62)).toBeLessThan(2);
    });

    it('dates payments monthly and clamps to the end of the month', () => {
        expect(paymentDate('2025-01-31', 1)).toBe('2025-02-28');
        expect(paymentDate('2025-01-15', 12)).toBe('2026-01-15');
    });

    it('pays only interest on an in fine loan, then the capital', () => {
        const rows = buildSchedule(loan({ kind: 'in_fine', durationMonths: 12, principal: 12000, annualRate: 6 })).rows;
        expect(rows[0]).toMatchObject({ payment: 60, principal: 0 });
        expect(rows[11]).toMatchObject({ payment: 12060, remaining: 0 });
    });

    it('handles a partial and a total deferral', () => {
        const partial = buildSchedule(loan({ deferralMonths: 12, deferralType: 'partial' })).rows;
        expect(partial[0]).toMatchObject({ payment: 500, principal: 0, remaining: 200000 });
        expect(partial[12].payment).toBe(monthlyPayment(200000, 3, 228));
        const total = buildSchedule(loan({ deferralMonths: 2, deferralType: 'total' })).rows;
        expect(total[0].payment).toBe(0);
        expect(total[1].remaining).toBeGreaterThan(200000);
        expect(total[total.length - 1].remaining).toBe(0);
    });

    it('changes the rate from a date without touching the past', () => {
        const base = buildSchedule(loan()).rows;
        const changed = buildSchedule(loan({ events: [{ id: 'e1', date: '2026-01-15', type: 'rate', annualRate: 2 }] })).rows;
        expect(changed.slice(0, 11)).toEqual(base.slice(0, 11));
        expect(changed[11].rate).toBe(2);
        expect(changed[11].payment).toBeLessThan(base[11].payment);
        expect(changed).toHaveLength(240);
    });

    it('caps early repayment penalties at 6 months of interest and 3 % of the capital due', () => {
        expect(earlyRepaymentPenalty(10000, 150000, 3)).toBe(150);
        expect(earlyRepaymentPenalty(150000, 150000, 6)).toBe(4500);
    });

    it('shortens the loan or lowers the payment after an early repayment', () => {
        const event = { id: 'p', date: '2027-01-01', type: 'early_repayment' as const, amount: 50000 };
        const shorter = buildSchedule(loan({ events: [{ ...event, mode: 'reduce_duration' }] }));
        const lower = buildSchedule(loan({ events: [{ ...event, mode: 'reduce_payment' }] }));
        expect(shorter.rows.length).toBeLessThan(240);
        expect(lower.rows).toHaveLength(240);
        expect(lower.rows[30].payment).toBeLessThan(1109.2);
        expect(shorter.totalPenalties).toBeGreaterThan(0);
        const full = buildSchedule(loan({ events: [{ ...event, mode: 'full' }] }));
        expect(full.rows[full.rows.length - 1].remaining).toBe(0);
        expect(full.rows.length).toBe(24);
    });

    it('computes insurance on the initial or remaining capital', () => {
        const initial = buildSchedule(loan({ insurance: { mode: 'initial', annualRate: 0.3 } })).rows;
        expect(initial[0].insurance).toBe(50);
        expect(initial[200].insurance).toBe(50);
        const remaining = buildSchedule(loan({ insurance: { mode: 'remaining', annualRate: 0.3 } })).rows;
        expect(remaining[200].insurance).toBeLessThan(50);
    });

    it('reads the capital due at a date and the TAEG', () => {
        const l = loan();
        expect(remainingAt(l, '2024-12-01')).toBe(0);
        expect(remainingAt(l, '2025-02-20')).toBe(199390.8);
        const apr = annualPercentageRate(loan({ fees: 1000, insurance: { mode: 'initial', annualRate: 0.3 } }));
        expect(apr).toBeGreaterThan(3.3);
        expect(apr).toBeLessThan(3.7);
    });

    it('keeps the contract length when the payment rounded to the cent would repay a small loan early', () => {
        // 1 017 at ~10 % over 355 months: 8.9455 rounded up to 8.95 used to end the loan at month 354
        const schedule = buildSchedule(loan({ principal: 1017, annualRate: 9.999971980916293, durationMonths: 355 }));
        expect(schedule.rows).toHaveLength(355);
        expect(schedule.rows[354].remaining).toBe(0);
        expect(Math.abs(schedule.rows.reduce((sum, row) => sum + row.principal, 0) - 1017)).toBeLessThan(0.05);
        // the usual quote is unchanged
        expect(monthlyPayment(1017, 9.999971980916293, 355)).toBe(8.95);
    });

    it('always repays the capital exactly (property)', async () => {
        await fc.assert(fc.property(
            fc.integer({ min: 1000, max: 1_000_000 }),
            fc.double({ min: 0, max: 10, noNaN: true }),
            fc.integer({ min: 1, max: 360 }),
            (principal, rate, months) => {
                const schedule = buildSchedule(loan({ principal, annualRate: rate, durationMonths: months }));
                const repaid = schedule.rows.reduce((sum, row) => sum + row.principal, 0);
                return schedule.rows.length === months && Math.abs(repaid - principal) < 0.05 && schedule.rows[months - 1].remaining === 0;
            }
        ), { numRuns: 200 });
    });
});
