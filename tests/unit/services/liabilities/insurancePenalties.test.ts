import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../../src/services/currencyService', () => ({
    currencyService: {
        getExchangeRates: async () => ({}),
        convertAmount: (amount: number) => amount,
    },
}));

import { db } from '../../../../src/services/db';
import { annualPercentageRate, buildSchedule, monthlyPayment, penaltyFor, type PenaltyContext } from '../../../../src/services/liabilities/amortization';
import { loanSuggestions, matchPayments } from '../../../../src/services/liabilities/cashflowLink';
import { liabilityService, overviewOf, simulateEarlyRepayment, type LiabilityInput } from '../../../../src/services/liabilities/liabilityService';
import { renegotiationAdvice } from '../../../../src/services/liabilities/rateWatch';
import { createLiabilityTool, recordLiabilityEventTool, simulateEarlyRepaymentTool } from '../../../../src/services/ai/tools/liabilityTools';
import type { Liability, LiabilityKind } from '../../../../src/types/liabilities';
import type { CashflowOperation, RecurringSeries } from '../../../../src/types/cashflow';

const loan = (overrides: Partial<Liability> = {}): Liability => ({
    id: 'l1', ownerId: 'u', name: 'Home', kind: 'amortizing', currency: 'EUR', principal: 200000, annualRate: 3,
    startDate: '2025-01-15', durationMonths: 240, share: 1, events: [], paymentAccountId: 'acc', createdAt: '', updatedAt: '', ...overrides,
});
const op = (id: string, date: string, amount: number, accountId = 'acc'): CashflowOperation => ({
    id, accountId, accountName: 'Bank', date, amount: -amount, originalAmount: -amount, currency: 'EUR', direction: 'out',
    label: 'PRELEVEMENT', rawLabel: 'PRELEVEMENT', merchantKey: 'prelevement', categoryId: 'housing', excluded: false,
} as unknown as CashflowOperation);
const series = (overrides: Partial<RecurringSeries>): RecurringSeries => ({
    key: 'out:pret', merchantKey: 'pret', label: 'ECHEANCE PRET', categoryId: 'housing', direction: 'out', cadence: 'monthly',
    intervalDays: 30, averageAmount: 650, lastAmount: 650, priceChange: null, firstDate: '2025-02-05', lastDate: '2025-06-05',
    nextDate: '2025-07-05', occurrences: 5, operationIds: [], ...overrides,
});
const context = (overrides: Partial<PenaltyContext>): PenaltyContext => ({
    kind: 'consumer', amount: 12000, remainingBefore: 20000, annualRate: 5, date: '2026-01-10', originalEndDate: '2028-01-10',
    monthsLeft: 24, repaidLast12Months: 0, ...overrides,
});

describe('early repayment penalty by loan kind', () => {
    it('caps property loans at 6 months of interest and 3 % of the capital due (R313-25)', () => {
        for (const kind of ['amortizing', 'in_fine', 'step', 'bridge'] as LiabilityKind[]) {
            expect(penaltyFor(context({ kind, amount: 20000, remainingBefore: 150000, annualRate: 3 }))).toBe(300);
            expect(penaltyFor(context({ kind, amount: 150000, remainingBefore: 150000, annualRate: 8 }))).toBe(4500);
        }
    });

    it('charges consumer and car credit 1 % or 0.5 % above 10 000 over 12 months, within the interest still due (L312-34)', () => {
        expect(penaltyFor(context({}))).toBe(120);
        expect(penaltyFor(context({ kind: 'auto' }))).toBe(120);
        expect(penaltyFor(context({ originalEndDate: '2026-12-10', monthsLeft: 12 }))).toBe(60);
        expect(penaltyFor(context({ amount: 3000 }))).toBe(0);
        expect(penaltyFor(context({ amount: 10000 }))).toBe(0);
        expect(penaltyFor(context({ amount: 3000, repaidLast12Months: 8000 }))).toBe(30);
        const interestLeft = monthlyPayment(20000, 1, 2) * 2 - 20000;
        expect(penaltyFor(context({ amount: 20000, annualRate: 1, monthsLeft: 2, originalEndDate: '2026-03-10' }))).toBe(Math.round(interestLeft * 100) / 100);
    });

    it('charges nothing on revolving, zero-rate and family loans', () => {
        for (const kind of ['revolving', 'zero_rate', 'family'] as LiabilityKind[]) {
            expect(penaltyFor(context({ kind, amount: 50000, remainingBefore: 80000 }))).toBe(0);
        }
    });

    it('counts the early repayments of the 12 months before in the schedule', () => {
        const consumer = loan({
            kind: 'consumer', principal: 30000, annualRate: 5, startDate: '2025-01-10', durationMonths: 60, events: [
                { id: 'e1', date: '2025-07-01', type: 'early_repayment', amount: 6000, mode: 'reduce_payment' },
                { id: 'e2', date: '2025-11-01', type: 'early_repayment', amount: 6000, mode: 'reduce_payment' },
                { id: 'e3', date: '2026-09-01', type: 'early_repayment', amount: 3000, mode: 'reduce_payment' },
            ],
        });
        const penalties = buildSchedule(consumer).rows.filter(row => row.prepayment).map(row => row.penalty);
        expect(penalties).toEqual([0, 60, 0]);
    });

    it('uses the penalty typed by the user instead, 0 included', () => {
        const repaid = (penalty?: number): number => buildSchedule(loan({
            events: [{ id: 'e', date: '2026-12-04', type: 'early_repayment', amount: 30000, mode: 'reduce_duration', ...(penalty === undefined ? {} : { penalty }) }],
        })).totalPenalties;
        expect(repaid()).toBe(450);
        expect(repaid(0)).toBe(0);
        expect(repaid(200)).toBe(200);
    });

    it('stops the insurance after a full repayment', () => {
        const schedule = buildSchedule(loan({
            principal: 100000, durationMonths: 120, insurance: { mode: 'initial', annualRate: 0.36 },
            events: [{ id: 'e', date: '2025-12-20', type: 'early_repayment', amount: 0, mode: 'full' }],
        }));
        expect(schedule.rows).toHaveLength(12);
        expect(schedule.rows[11]).toMatchObject({ payment: 0, insurance: 0, remaining: 0 });
        expect(schedule.totalInsurance).toBe(330);
    });

    it('runs a short consumer loan without insurance end to end', () => {
        const machine = loan({ name: 'Washing machine', kind: 'consumer', principal: 3000, annualRate: 4.9, durationMonths: 24, startDate: '2026-01-05' });
        const schedule = buildSchedule(machine);
        expect(schedule.rows).toHaveLength(24);
        expect(schedule.rows[0].payment).toBe(monthlyPayment(3000, 4.9, 24));
        expect(schedule.rows[23].remaining).toBe(0);
        expect(schedule.totalInsurance).toBe(0);
        expect(schedule.totalCost).toBe(schedule.totalInterest);
        const apr = annualPercentageRate(machine, schedule) ?? 0;
        expect(apr).toBeGreaterThan(4.9);
        expect(apr).toBeLessThan(5.1);
        const overview = overviewOf(machine, '2026-03-01');
        expect(overview.insurancePremium).toBe(0);
        expect(overview.installment).toBe(overview.monthlyPayment);
        const early = simulateEarlyRepayment(machine, 0, '2026-07-01', 'full');
        expect(early.penalty).toBe(0);
        expect(early.interestSaved).toBeGreaterThan(0);
    });
});

describe('insurance from another insurer, debited apart', () => {
    const delegated = loan({ insurance: { mode: 'fixed', monthlyAmount: 25, insurer: 'Mutual insurer', paidSeparately: true, paymentAccountId: 'ins' } });

    it('needs both debits, and says which one is missing', () => {
        const rows = buildSchedule(delegated).rows;
        expect(rows[0]).toMatchObject({ payment: 1109.2, insurance: 25, insuranceSeparate: true, insuranceAccountId: 'ins' });
        const status = matchPayments(delegated, rows, [
            op('a', '2025-02-15', 1109.2), op('b', '2025-02-17', 25, 'ins'),
            op('c', '2025-03-14', 1109.2),
            op('d', '2025-04-16', 25, 'ins'),
            op('e', '2025-06-15', 1109.2), op('f', '2025-06-15', 25),
        ], '2025-06-20');
        expect([...status.values()]).toEqual(['paid', 'insurance_missing', 'installment_missing', 'missing', 'insurance_missing']);
    });

    it('looks for the premium on the loan account when no other is given, and keeps one debit for the lender\'s insurance', () => {
        const sameAccount = loan({ insurance: { mode: 'fixed', monthlyAmount: 25, paidSeparately: true } });
        const rows = buildSchedule(sameAccount).rows;
        expect(matchPayments(sameAccount, rows, [op('a', '2025-02-15', 1109.2), op('b', '2025-02-15', 25)], '2025-02-20').get(1)).toBe('paid');
        const bundled = loan({ insurance: { mode: 'fixed', monthlyAmount: 25, insurer: 'Mutual insurer' } });
        const bundledRows = buildSchedule(bundled).rows;
        expect(bundledRows[0].insuranceSeparate).toBeUndefined();
        expect(matchPayments(bundled, bundledRows, [op('a', '2025-02-15', 1134.2)], '2025-02-20').get(1)).toBe('paid');
    });

    it('does not offer the premium or the installment as a new loan', () => {
        const known = [{ monthlyPayment: 1134.2, installment: 1109.2, insurancePremium: 25 }];
        expect(loanSuggestions([series({ label: 'PRELEVEMENT PRET', averageAmount: 25 })], known, [])).toHaveLength(0);
        expect(loanSuggestions([series({ averageAmount: 1109.2 })], known, [])).toHaveLength(0);
        expect(loanSuggestions([series({ label: 'ASSURANCE PRET IMMO', categoryId: 'insurance', averageAmount: 40 })], [], [])).toHaveLength(0);
        expect(loanSuggestions([series({ averageAmount: 800 })], known, [])).toHaveLength(1);
    });

    it('keeps net worth to the capital due and the premium in the cost', () => {
        const overview = overviewOf(delegated, '2025-03-01');
        expect(overview.installment).toBe(1109.2);
        expect(overview.insurancePremium).toBe(25);
        expect(overview.monthlyPayment).toBe(1134.2);
        expect(overview.remaining).toBe(buildSchedule(loan()).rows[0].remaining);
        expect(overview.totalCost - overviewOf(loan(), '2025-03-01').totalCost).toBeCloseTo(240 * 25, 2);
    });
});

describe('services and AI tools', () => {
    const base: LiabilityInput = { name: 'Home', kind: 'amortizing', currency: 'EUR', principal: 200000, annualRate: 3, startDate: '2025-01-15', durationMonths: 240, share: 1 };

    beforeEach(() => { localStorage.clear(); db.saveLiabilities([]); });

    it('refuses a bad insurance or a negative penalty', async () => {
        expect(await liabilityService.create({ ...base, insurance: { mode: 'fixed', monthlyAmount: -1 } })).toEqual({ success: false, error: 'invalid_insurance' });
        expect(await liabilityService.create({ ...base, insurance: { mode: 'initial', annualRate: 12 } })).toEqual({ success: false, error: 'invalid_insurance' });
        const created = await liabilityService.create({ ...base, insurance: { mode: 'remaining', annualRate: 0.2, insurer: 'Mutual insurer', paidSeparately: true } });
        if (!created.success) throw new Error('create');
        expect((await liabilityService.addEvent(created.value.id, { date: '2026-01-01', type: 'early_repayment', amount: 1000, mode: 'reduce_duration', penalty: -5 })).success).toBe(false);
        expect((await liabilityService.addEvent(created.value.id, { date: '2026-01-01', type: 'insurance', insurance: { mode: 'remaining', annualRate: 40 } })).success).toBe(false);
    });

    it('simulates with the penalty actually charged', async () => {
        const created = await liabilityService.create(base);
        if (!created.success) throw new Error('create');
        expect(simulateEarlyRepayment(created.value, 30000, '2026-12-04', 'reduce_duration').penalty).toBe(450);
        const waived = simulateEarlyRepayment(created.value, 30000, '2026-12-04', 'reduce_duration', 0);
        expect(waived.penalty).toBe(0);
        expect(waived.netGain).toBe(waived.interestSaved);
        const tool = await simulateEarlyRepaymentTool.execute({ liabilityId: created.value.id, amount: 30000, date: '2026-12-04', penalty: 100 }, {}) as { penalty: number };
        expect(tool.penalty).toBe(100);
    });

    it('create and change a delegated insurance and a penalty through the AI tools', async () => {
        const created = await createLiabilityTool.execute({
            name: 'Flat', principal: 150000, annualRate: 3.5, startDate: '2025-03-01', durationMonths: 300,
            insuranceMonthly: 30, insurer: 'Mutual insurer', insurancePaidSeparately: true, insuranceAccountId: 'ins',
        }, {});
        expect(created.success).toBe(true);
        const id = created.liabilityId as string;
        expect(liabilityService.get(id)?.insurance).toEqual({ mode: 'fixed', monthlyAmount: 30, insurer: 'Mutual insurer', paidSeparately: true, paymentAccountId: 'ins' });

        expect((await recordLiabilityEventTool.execute({ liabilityId: id, date: '2026-03-01', type: 'insurance', insuranceMode: 'remaining', insuranceRate: 0.15, insurer: 'Other insurer' }, {})).success).toBe(true);
        expect((await recordLiabilityEventTool.execute({ liabilityId: id, date: '2027-03-01', type: 'early_repayment', amount: 20000, mode: 'reduce_duration', penalty: 0 }, {})).success).toBe(true);
        expect((await recordLiabilityEventTool.execute({ liabilityId: id, date: '2028-03-01', type: 'insurance' }, {})).success).toBe(true);

        const stored = liabilityService.get(id) as Liability;
        expect(stored.events.map(event => (event.type === 'insurance' ? event.insurance?.mode ?? null : event.type === 'early_repayment' ? event.penalty : null))).toEqual(['remaining', 0, null]);
        const schedule = buildSchedule(stored);
        expect(schedule.totalPenalties).toBe(0);
        expect(schedule.rows.find(row => row.date > '2028-03-01')?.insurance).toBe(0);
    });

    it('takes no penalty into the renegotiation of a family loan', () => {
        const family = loan({ kind: 'family', principal: 250000, annualRate: 4.5, startDate: '2024-01-15', durationMonths: 300 });
        expect(renegotiationAdvice(family, { value: 3, period: '2026-10', source: 'ecb' }, '2026-11-01').penalty).toBe(0);
        expect(renegotiationAdvice({ ...family, kind: 'amortizing' }, { value: 3, period: '2026-10', source: 'ecb' }, '2026-11-01').penalty).toBeGreaterThan(0);
    });
});

describe('several loans at once', () => {
    it('never lets one debit pay two loans of the same amount', () => {
        const first = loan({ id: 'a' });
        const second = loan({ id: 'b' });
        const operations = [op('x', '2025-02-15', 1109.2), op('y', '2025-03-15', 1109.2), op('z', '2025-03-16', 1109.2)];
        const used = new Set<string>();
        const a = matchPayments(first, buildSchedule(first).rows, operations, '2025-03-20', used);
        const b = matchPayments(second, buildSchedule(second).rows, operations, '2025-03-20', used);
        expect([...a.values()]).toEqual(['paid', 'paid']);
        expect([...b.values()]).toEqual(['missing', 'paid']);
    });
});
