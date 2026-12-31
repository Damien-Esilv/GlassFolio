/**
 * Link between loans and bank operations (Epic E09 — TGLA-290), pure functions: a schedule row is paid when an
 * expense of about the same amount left the payment account within a week of its date; a monthly debit whose label
 * reads like a loan, with no loan behind it, is offered as a new loan.
 *
 * Insurance taken from another insurer (délégation d'assurance) is often debited apart: the row is then paid when
 * both debits are found, the installment on the loan's account and the premium on the insurance account.
 */
import type { Liability, ScheduleRow } from '../../types/liabilities';
import type { CashflowOperation, RecurringSeries } from '../../types/cashflow';

/** missing: nothing found; installment_missing / insurance_missing: only the other of the two separate debits was found */
export type PaymentStatus = 'paid' | 'missing' | 'installment_missing' | 'insurance_missing';

/** Days either side of the due date, and the relative gap allowed on the amount */
const DATE_WINDOW_DAYS = 7;
const AMOUNT_TOLERANCE = 0.02;
const DAY_MS = 86_400_000;
const LOAN_LABEL = /\b(pr[eê]t|cr[eé]dit|emprunt|[eé]ch[eé]ance|loan|mortgage|immo)/i;

const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const close = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1, Math.abs(b) * AMOUNT_TOLERANCE);

/**
 * Status of each payment due by `on`, keyed by row index; each operation pays one row at most. Pass the same `used`
 * set across several loans so that one debit never pays two loans (two loans of the same amount, same account).
 */
export function matchPayments(loan: Liability, rows: ScheduleRow[], operations: readonly CashflowOperation[], on: string, used: Set<string> = new Set()): Map<number, PaymentStatus> {
    const outgoing = operations.filter(op => op.direction === 'out' && !op.excluded);
    const take = (amount: number, day: number, accountId: string | undefined): boolean => {
        const match = outgoing.find(op => !used.has(op.id)
            && (!accountId || op.accountId === accountId)
            && Math.abs(dayNumber(op.date) - day) <= DATE_WINDOW_DAYS
            && close(Math.abs(op.originalAmount), amount));
        if (match) used.add(match.id);
        return match !== undefined;
    };
    const result = new Map<number, PaymentStatus>();
    for (const row of rows) {
        if (row.date > on) break;
        const day = dayNumber(row.date);
        if (row.insuranceSeparate) {
            const installment = row.payment <= 0 || take(row.payment, day, loan.paymentAccountId);
            const premium = take(row.insurance, day, row.insuranceAccountId ?? loan.paymentAccountId);
            result.set(row.index, installment && premium ? 'paid' : installment ? 'insurance_missing' : premium ? 'installment_missing' : 'missing');
            continue;
        }
        const due = row.payment + row.insurance;
        if (due <= 0) continue;
        result.set(row.index, take(due, day, loan.paymentAccountId) ? 'paid' : 'missing');
    }
    return result;
}

/** Amounts a loan already accounts for each month: the full debit, and apart the installment and the premium. */
export interface KnownLoanAmounts {
    monthlyPayment: number;
    installment?: number;
    insurancePremium?: number;
}

/** E52 category of insurance premiums: a debit filed there is never a new loan */
const INSURANCE_CATEGORY = 'insurance';

/** Monthly debits that read like a loan and match no loan's installment, premium or both together. */
export function loanSuggestions(series: RecurringSeries[], loans: KnownLoanAmounts[], dismissed: readonly string[]): RecurringSeries[] {
    const known = loans.flatMap(loan => [loan.monthlyPayment, loan.installment ?? 0, loan.insurancePremium ?? 0]).filter(amount => amount > 0);
    return series.filter(item => item.direction === 'out'
        && item.cadence === 'monthly'
        && item.occurrences >= 3
        && item.categoryId !== INSURANCE_CATEGORY
        && LOAN_LABEL.test(item.label)
        && !dismissed.includes(item.key)
        && !known.some(amount => close(item.averageAmount, amount)));
}
