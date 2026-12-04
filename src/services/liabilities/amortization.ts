/**
 * Amortization engine (Epic E09, TGLA-035): pure functions, no storage.
 *
 * Monthly schedule of a loan from its terms and its dated events. An event applies from the first
 * payment on or after its date; the months before stay as they were. Amounts are rounded to the cent
 * each month and the last payment settles what is left.
 */

import type { Liability, LiabilityEvent, LiabilityInsurance, ScheduleRow, ScheduleSummary } from '../../types/liabilities';

const round = (value: number): number => Math.round(value * 100) / 100;

/** Constant monthly payment of a loan (interest and capital, insurance excluded). */
export function monthlyPayment(principal: number, annualRate: number, months: number): number {
    if (months <= 0) return round(principal);
    const r = annualRate / 100 / 12;
    if (r < 1e-9) return round(principal / months);
    return round((principal * r) / (1 - Math.pow(1 + r, -months)));
}

/** Months needed to repay a capital with a given payment (rounded up), or null if the payment never covers the interest. */
export function monthsToRepay(principal: number, annualRate: number, payment: number): number | null {
    const r = annualRate / 100 / 12;
    if (payment <= 0) return null;
    if (r < 1e-9) return Math.ceil(principal / payment);
    if (payment <= principal * r) return null;
    return Math.ceil(-Math.log(1 - (principal * r) / payment) / Math.log(1 + r));
}

/** Legal cap on early repayment penalties (France): 6 months of interest on the repaid amount, at most 3 % of the capital due. */
export function earlyRepaymentPenalty(amount: number, remainingBefore: number, annualRate: number): number {
    const sixMonths = amount * (annualRate / 100 / 12) * 6;
    return round(Math.max(0, Math.min(sixMonths, remainingBefore * 0.03)));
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

    const recompute = (month: number): void => {
        payment = monthlyPayment(remaining, rate, endMonth - month + 1);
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
                const fee = event.penalty ?? earlyRepaymentPenalty(amount, remaining, rate);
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
