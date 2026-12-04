import { describe, it, expect } from 'vitest';
import { loanSuggestions, matchPayments } from '../../../../src/services/liabilities/cashflowLink';
import { buildSchedule } from '../../../../src/services/liabilities/amortization';
import type { Liability } from '../../../../src/types/liabilities';
import type { CashflowOperation, RecurringSeries } from '../../../../src/types/cashflow';

const loan: Liability = {
    id: 'l1', ownerId: 'u', name: 'Home', kind: 'amortizing', currency: 'EUR', principal: 200000, annualRate: 3,
    startDate: '2025-01-15', durationMonths: 240, share: 1, events: [], paymentAccountId: 'acc', createdAt: '', updatedAt: '',
};
const op = (id: string, date: string, amount: number, accountId = 'acc'): CashflowOperation => ({
    id, accountId, accountName: 'Bank', date, amount: -amount, originalAmount: -amount, currency: 'EUR', direction: 'out',
    label: 'PRET IMMO', rawLabel: 'PRET IMMO', merchantKey: 'pret immo', categoryId: 'housing', excluded: false,
} as unknown as CashflowOperation);
const series = (overrides: Partial<RecurringSeries>): RecurringSeries => ({
    key: 'out:pret', merchantKey: 'pret', label: 'ECHEANCE PRET', categoryId: 'housing', direction: 'out', cadence: 'monthly',
    intervalDays: 30, averageAmount: 650, lastAmount: 650, priceChange: null, firstDate: '2025-02-05', lastDate: '2025-06-05',
    nextDate: '2025-07-05', occurrences: 5, operationIds: [], ...overrides,
});

describe('loans and bank operations (TGLA-290)', () => {
    it('marks a payment paid when a debit of the same amount left the payment account within a week', () => {
        const rows = buildSchedule(loan).rows;
        const status = matchPayments(loan, rows, [op('a', '2025-02-17', 1109.2), op('b', '2025-03-15', 1109.2, 'other'), op('c', '2025-04-30', 1109.2)], '2025-04-20');
        expect(status.get(1)).toBe('paid');
        expect(status.get(2)).toBe('missing');
        expect(status.get(3)).toBe('missing');
        expect(status.has(4)).toBe(false);
    });

    it('offers a loan for a monthly loan-like debit, once', () => {
        expect(loanSuggestions([series({})], [], [])).toHaveLength(1);
        expect(loanSuggestions([series({})], [], ['out:pret'])).toHaveLength(0);
        expect(loanSuggestions([series({})], [{ monthlyPayment: 651 }], [])).toHaveLength(0);
        expect(loanSuggestions([series({ label: 'NETFLIX' })], [], [])).toHaveLength(0);
        expect(loanSuggestions([series({ cadence: 'yearly' })], [], [])).toHaveLength(0);
    });
});
