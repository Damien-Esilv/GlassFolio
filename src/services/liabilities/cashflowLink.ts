/**
 * Link between loans and bank operations (Epic E09 — TGLA-290), pure functions: a schedule row is paid when an
 * expense of about the same amount left the payment account within a week of its date; a monthly debit whose label
 * reads like a loan, with no loan behind it, is offered as a new loan.
 */
import type { Liability, ScheduleRow } from '../../types/liabilities';
import type { CashflowOperation, RecurringSeries } from '../../types/cashflow';

export type PaymentStatus = 'paid' | 'missing';

/** Days either side of the due date, and the relative gap allowed on the amount */
const DATE_WINDOW_DAYS = 7;
const AMOUNT_TOLERANCE = 0.02;
const DAY_MS = 86_400_000;
const LOAN_LABEL = /\b(pr[eê]t|cr[eé]dit|emprunt|[eé]ch[eé]ance|loan|mortgage|immo)/i;

const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const close = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1, Math.abs(b) * AMOUNT_TOLERANCE);

/** Status of each payment due by `on`, keyed by row index; each operation pays one row at most. */
export function matchPayments(loan: Liability, rows: ScheduleRow[], operations: CashflowOperation[], on: string): Map<number, PaymentStatus> {
    const candidates = operations.filter(op => op.direction === 'out' && !op.excluded && (!loan.paymentAccountId || op.accountId === loan.paymentAccountId));
    const used = new Set<string>();
    const result = new Map<number, PaymentStatus>();
    for (const row of rows) {
        if (row.date > on) break;
        const due = row.payment + row.insurance;
        if (due <= 0) continue;
        const day = dayNumber(row.date);
        const match = candidates.find(op => !used.has(op.id) && Math.abs(dayNumber(op.date) - day) <= DATE_WINDOW_DAYS && close(Math.abs(op.originalAmount), due));
        if (match) used.add(match.id);
        result.set(row.index, match ? 'paid' : 'missing');
    }
    return result;
}

/** Monthly debits that read like a loan and match no loan's current payment. */
export function loanSuggestions(series: RecurringSeries[], loans: Array<{ monthlyPayment: number }>, dismissed: readonly string[]): RecurringSeries[] {
    return series.filter(item => item.direction === 'out'
        && item.cadence === 'monthly'
        && item.occurrences >= 3
        && LOAN_LABEL.test(item.label)
        && !dismissed.includes(item.key)
        && !loans.some(loan => close(item.averageAmount, loan.monthlyPayment)));
}
