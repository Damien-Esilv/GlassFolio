/**
 * Amortization engine (Epic E09, TGLA-035): pure functions, no storage.
 *
 * Monthly schedule of a loan from its terms and its dated events. An event applies from the first
 * payment on or after its date; the months before stay as they were. Amounts are rounded to the cent
 * each month and the last payment settles what is left.
 */

import type { Liability, LiabilityEvent, LiabilityInsurance, LiabilityKind, ScheduleRow, ScheduleSummary } from '../../types/liabilities';
import { CONSUMER_LOAN_KINDS, PROPERTY_LOAN_KINDS } from '../../types/liabilities';

const round = (value: number): number => Math.round(value * 100) / 100;

/** Constant monthly payment of a loan (interest and capital, insurance excluded). */
export function monthlyPayment(principal: number, annualRate: number, months: number): number {
    return round(exactMonthlyPayment(principal, annualRate, months));
}

function exactMonthlyPayment(principal: number, annualRate: number, months: number): number {
    if (months <= 0) return principal;
    const r = annualRate / 100 / 12;
    if (r < 1e-9) return principal / months;
    return (principal * r) / (1 - Math.pow(1 + r, -months));
}

/**
 * Payment the schedule uses: the usual one, rounded to the nearest cent. On a small loan over a long term,
 * rounding up overpays a fraction of a cent each month and would repay it a month early; then the payment is
 * cut to the cent instead, so the contract keeps its length and the last payment settles the few cents left.
 */
function schedulePayment(principal: number, annualRate: number, months: number): number {
    const nearest = monthlyPayment(principal, annualRate, months);
    const needed = monthsToRepay(principal, annualRate, nearest);
    if (needed === null || needed >= months) return nearest;
    return Math.floor(exactMonthlyPayment(principal, annualRate, months) * 100 + 1e-6) / 100;
}

/** Months needed to repay a capital with a given payment (rounded up), or null if the payment never covers the interest. */
export function monthsToRepay(principal: number, annualRate: number, payment: number): number | null {
    const r = annualRate / 100 / 12;
    if (payment <= 0) return null;
    if (r < 1e-9) return Math.ceil(principal / payment);
    if (payment <= principal * r) return null;
    return Math.ceil(-Math.log(1 - (principal * r) / payment) / Math.log(1 + r));
}

/** Legal cap on property loan penalties (R313-25): 6 months of interest on the repaid amount, at most 3 % of the capital due. */
export function earlyRepaymentPenalty(amount: number, remainingBefore: number, annualRate: number): number {
    const sixMonths = amount * (annualRate / 100 / 12) * 6;
    return round(Math.max(0, Math.min(sixMonths, remainingBefore * 0.03)));
}

/** Consumer credit: early repayments up to this total over twelve months owe nothing (D312-15). */
export const CONSUMER_PENALTY_THRESHOLD = 10_000;

export interface PenaltyContext {
    kind: LiabilityKind;
    /** Amount repaid early */
    amount: number;
    /** Capital due just before the repayment */
    remainingBefore: number;
    annualRate: number;
    /** Day of the repayment and originally agreed end of the loan */
    date: string;
    originalEndDate: string;
    /** Monthly payments left until the originally agreed end */
    monthsLeft: number;
    /** Early repayments made in the twelve months before this one */
    repaidLast12Months: number;
}

/**
 * Highest penalty the law allows for an early repayment, by loan kind (France):
 * property loans (R313-25): min(6 months of interest on the amount at the loan rate, 3 % of the capital due);
 * consumer and auto credit (L312-34, D312-15): none when early repayments over 12 months total 10 000 or less,
 * else 1 % of the amount with more than a year left to the agreed end, 0.5 % otherwise, never more than the
 * interest the amount would still have borne; revolving, zero rate (PTZ) and family loans: none.
 */
export function penaltyFor(context: PenaltyContext): number {
    const { kind, amount, remainingBefore, annualRate } = context;
    if (amount <= 0) return 0;
    if (PROPERTY_LOAN_KINDS.includes(kind)) return earlyRepaymentPenalty(amount, remainingBefore, annualRate);
    if (!CONSUMER_LOAN_KINDS.includes(kind)) return 0;
    if (context.repaidLast12Months + amount <= CONSUMER_PENALTY_THRESHOLD) return 0;
    const share = paymentDate(context.date, 12) < context.originalEndDate.slice(0, 10) ? 0.01 : 0.005;
    const months = Math.max(0, context.monthsLeft);
    const interestLeft = months > 0 ? Math.max(0, monthlyPayment(amount, annualRate, months) * months - amount) : 0;
    return round(Math.max(0, Math.min(amount * share, interestLeft)));
}

/** Date of the n-th monthly payment (n = 1 is one month after the start), clamped to the month's last day. */
export function paymentDate(startDate: string, n: number): string {
    const start = new Date(`${startDate.slice(0, 10)}T00:00:00Z`);
    const day = start.getUTCDate();
    const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + n, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    return target.toISOString().slice(0, 10);
}

function insuranceOf(insurance: LiabilityInsurance | null | undefined, principal: number, remaining: number): number {
    if (!insurance) return 0;
    if (insurance.mode === 'fixed') return round(Math.max(0, insurance.monthlyAmount ?? 0));
    const base = insurance.mode === 'initial' ? principal : remaining;
    return round(base * ((insurance.annualRate ?? 0) / 100 / 12));
}

const sortEvents = (events: readonly LiabilityEvent[]): LiabilityEvent[] =>
    [...events].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

/** Full schedule of a loan. */
export function buildSchedule(loan: Liability): ScheduleSummary {
    const rows: ScheduleRow[] = [];
    const events = sortEvents(loan.events ?? []);
    let eventIndex = 0;
    let rate = loan.annualRate;
    let insurance: LiabilityInsurance | null = loan.insurance ?? null;
    let remaining = loan.principal;
    const deferral = Math.max(0, Math.min(loan.deferralMonths ?? 0, loan.durationMonths - 1));
    let endMonth = loan.durationMonths;
    let payment: number | null = null;
    let totalPenalties = 0;
    const originalEndDate = paymentDate(loan.startDate, loan.durationMonths);
    const repayments: Array<{ date: string; amount: number }> = [];

    const recompute = (month: number): void => {
        payment = schedulePayment(remaining, rate, endMonth - month + 1);
    };

    for (let month = 1; month <= endMonth && remaining > 0.004; month += 1) {
        const date = paymentDate(loan.startDate, month);
        let prepayment = 0;
        let penalty = 0;
        // Events dated after the previous payment and up to this one apply from this payment
        while (eventIndex < events.length && events[eventIndex].date.slice(0, 10) <= date) {
            const event = events[eventIndex];
            eventIndex += 1;
            if (event.type === 'rate') {
                rate = event.annualRate;
                payment = null;
            } else if (event.type === 'insurance') {
                insurance = event.insurance;
            } else {
                const amount = event.mode === 'full' ? remaining : Math.min(Math.max(0, event.amount), remaining);
                const day = event.date.slice(0, 10);
                const yearBefore = paymentDate(day, -12);
                const fee = event.penalty !== undefined && Number.isFinite(event.penalty)
                    ? round(Math.max(0, event.penalty))
                    : penaltyFor({
                        kind: loan.kind, amount, remainingBefore: remaining, annualRate: rate, date: day, originalEndDate,
                        monthsLeft: loan.durationMonths - month + 1,
                        repaidLast12Months: repayments.filter(item => item.date > yearBefore).reduce((sum, item) => sum + item.amount, 0),
                    });
                repayments.push({ date: day, amount });
                remaining = round(remaining - amount);
                prepayment += amount;
                penalty += fee;
                if (event.mode === 'reduce_duration' && payment !== null && month > deferral) {
                    const left = monthsToRepay(remaining, rate, payment);
                    if (left !== null) endMonth = month - 1 + left;
                } else {
                    payment = null;
                }
            }
        }
        totalPenalties += penalty;

        if (remaining <= 0.004) {
            rows.push({ index: month, date, payment: 0, interest: 0, principal: 0, insurance: 0, remaining: 0, prepayment: round(prepayment), penalty: round(penalty), rate });
            break;
        }

        const interest = round(remaining * (rate / 100 / 12));
        const premium = insuranceOf(insurance, loan.principal, remaining);
        const separate = premium > 0 && insurance?.paidSeparately === true;
        const premiumAccount = insurance?.paymentAccountId || loan.paymentAccountId;
        let capital: number;
        let paid: number;

        if (month <= deferral) {
            if (loan.deferralType === 'total') {
                remaining = round(remaining + interest);
                capital = -interest;
                paid = 0;
            } else {
                capital = 0;
                paid = interest;
            }
        } else if (loan.kind === 'in_fine') {
            capital = month === endMonth ? remaining : 0;
            paid = round(interest + capital);
        } else {
            const step = (loan.steps ?? []).filter(item => item.fromMonth <= month).sort((a, b) => b.fromMonth - a.fromMonth)[0];
            if (step && loan.kind === 'step') {
                paid = step.payment;
            } else {
                if (payment === null) recompute(month);
                paid = payment ?? 0;
            }
            capital = round(paid - interest);
            if (month === endMonth || capital >= remaining) {
                capital = remaining;
                paid = round(interest + capital);
            }
        }

        if (month > deferral || loan.deferralType !== 'total') remaining = round(remaining - Math.max(0, capital));
        rows.push({
            index: month,
            date,
            payment: paid,
            interest,
            principal: round(capital),
            insurance: premium,
            ...(separate ? { insuranceSeparate: true, ...(premiumAccount ? { insuranceAccountId: premiumAccount } : {}) } : {}),
            remaining,
            ...(prepayment > 0 ? { prepayment: round(prepayment), penalty: round(penalty) } : {}),
            rate,
        });
    }

    const totalInterest = round(rows.reduce((sum, row) => sum + row.interest, 0));
    const totalInsurance = round(rows.reduce((sum, row) => sum + row.insurance, 0));
    const guaranteeKept = Math.max(0, (loan.guaranteeCost ?? 0) - (loan.guaranteeRefund ?? 0));
    return {
        rows,
        totalInterest,
        totalInsurance,
        totalPenalties: round(totalPenalties),
        totalCost: round(totalInterest + totalInsurance + (loan.fees ?? 0) + guaranteeKept + totalPenalties),
        endDate: rows.length > 0 ? rows[rows.length - 1].date : loan.startDate.slice(0, 10),
    };
}

/** Capital still due on a date (after the payments due up to that date), for the whole loan. */
export function remainingAt(loan: Liability, date: string, schedule: ScheduleSummary = buildSchedule(loan)): number {
    const day = date.slice(0, 10);
    if (day < loan.startDate.slice(0, 10)) return 0;
    let remaining = loan.principal;
    for (const row of schedule.rows) {
        if (row.date > day) break;
        remaining = row.remaining;
    }
    return remaining;
}

/** Next payment on or after a date, or null when the loan is repaid. */
export function nextPayment(schedule: ScheduleSummary, date: string): ScheduleRow | null {
    const day = date.slice(0, 10);
    return schedule.rows.find(row => row.date >= day && row.payment > 0) ?? null;
}

/**
 * Annual percentage rate (TAEG): the rate that equates the capital actually received (minus fees and
 * kept guarantee) with the payments and insurance, compounded monthly as in the French definition.
 */
export function annualPercentageRate(loan: Liability, schedule: ScheduleSummary = buildSchedule(loan)): number | null {
    const received = loan.principal - (loan.fees ?? 0) - Math.max(0, (loan.guaranteeCost ?? 0) - (loan.guaranteeRefund ?? 0));
    const flows = schedule.rows.map(row => row.payment + row.insurance + (row.prepayment ?? 0) + (row.penalty ?? 0));
    if (received <= 0 || flows.length === 0) return null;
    const presentValue = (monthly: number): number => flows.reduce((sum, flow, index) => sum + flow / Math.pow(1 + monthly, index + 1), 0);
    let low = 0;
    let high = 1;
    if (presentValue(low) < received) return 0;
    for (let i = 0; i < 100; i += 1) {
        const mid = (low + high) / 2;
        if (presentValue(mid) > received) low = mid; else high = mid;
    }
    return Math.round((Math.pow(1 + low, 12) - 1) * 10000) / 100;
}
