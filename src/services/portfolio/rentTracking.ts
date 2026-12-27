/**
 * Rents month by month (Epic E57), pure functions: for each month a rent is due, what the bank shows. A month without
 * its rent is said so and asks the user (late, tenant gone, set aside); the app never makes a property vacant by itself.
 * What the bank shows and what is only expected are always told apart.
 */
import type { PropertyTenancy, ScpiFacts } from '../../types';
import { containsWords, normalizeText } from '../cashflow/text';

/** Cash flow category of the rents received */
export const RENTAL_INCOME_CATEGORY = 'rental_income';

export interface RentedProperty {
    instrumentId: string;
    /** Share of the property the user holds, 0 to 1 */
    share: number;
    tenancy: PropertyTenancy;
}

export interface RentOperation {
    id: string;
    date: string;
    /** Signed, in the property's currency */
    amount: number;
    rawLabel: string;
    categoryId: string;
}

export const RENT_DECISIONS = ['late', 'tenant_left', 'ignored'] as const;

/** What the user answers about a rent that did not come. */
export interface RentDecision {
    instrumentId: string;
    /** YYYY-MM */
    month: string;
    decision: typeof RENT_DECISIONS[number];
}

/** expected: not due yet, or due a few days ago · missing: nothing came and the user has not answered */
export type RentStatus = 'received' | 'partial' | 'expected' | 'missing' | RentDecision['decision'];

export interface RentMonth {
    /** YYYY-MM */
    month: string;
    dueDate: string;
    /** The user's share, charges included */
    expected: number;
    received: number;
    status: RentStatus;
    operationIds: string[];
}

const DAY_MS = 86_400_000;
/** A rent paid up to a week early is the one about to be due */
const EARLY_DAYS = 7;
/** Bank transfers and weekends: a rent is not missing before that */
const GRACE_DAYS = 5;
/** Rounding, or a transfer fee */
const TOLERANCE = 0.02;
const DEFAULT_MONTHS = 12;
const DEFAULT_DUE_DAY = 1;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const time = (day: string): number => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
const shiftDays = (day: string, days: number): string => new Date(time(day) + days * DAY_MS).toISOString().slice(0, 10);
const daysIn = (month: string): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const shiftMonth = (month: string, by: number): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);

/** The user's share of a full month, charges included; 0 when no monthly rent is known. */
export const monthlyDue = ({ tenancy, share }: RentedProperty): number => (tenancy.monthlyRent ? round2((tenancy.monthlyRent + (tenancy.monthlyCharges ?? 0)) * share) : 0);

function dueDateOf(month: string, tenancy: PropertyTenancy): string {
    const day = Math.min(tenancy.dueDay ?? DEFAULT_DUE_DAY, daysIn(month));
    const due = `${month}-${String(day).padStart(2, '0')}`;
    return tenancy.leaseStart && due < tenancy.leaseStart ? tenancy.leaseStart : due;
}

/** Part of a month the lease covers: its first and last months are rarely whole. */
function coveredShare(month: string, { leaseStart, leaseEnd }: PropertyTenancy): number {
    const days = daysIn(month);
    const first = leaseStart?.slice(0, 7) === month ? Number(leaseStart.slice(8, 10)) : 1;
    const last = leaseEnd?.slice(0, 7) === month ? Number(leaseEnd.slice(8, 10)) : days;
    return Math.max(0, last - first + 1) / days;
}

/** The month a payment is for: the next one when it comes just before its due day. */
function monthPaid(day: string, tenancy: PropertyTenancy): string {
    const month = day.slice(0, 7);
    const next = shiftMonth(month, 1);
    if (day >= shiftDays(dueDateOf(next, tenancy), -EARLY_DAYS)) return next;
    return day >= shiftDays(dueDateOf(month, tenancy), -EARLY_DAYS) ? month : shiftMonth(month, -1);
}

export interface RentTrackingInput {
    property: RentedProperty;
    operations: readonly RentOperation[];
    decisions: readonly RentDecision[];
    /** YYYY-MM-DD */
    today: string;
    /** Months looked at, the current one included */
    months?: number;
    /** First and last bank operations: a month they do not cover proves nothing. Null without a bank account. */
    coverage?: { start: string; end: string } | null;
    /** Operations already given to a property: shared between calls, a payment never pays two rents */
    used?: Set<string>;
}

/** Each month a rent is due up to today's, oldest first; empty without a monthly rent (a short let has none). */
export function rentMonths({ property, operations, decisions, today, months = DEFAULT_MONTHS, coverage, used = new Set() }: RentTrackingInput): RentMonth[] {
    const { tenancy, instrumentId } = property;
    const full = monthlyDue(property);
    if (full <= 0 || coverage === null) return [];
    const words = normalizeText(tenancy.bankLabel ?? '');
    const payments = operations
        .filter(({ id, amount, categoryId, rawLabel }) => amount > 0 && !used.has(id) && (words ? containsWords(normalizeText(rawLabel), words) : categoryId === RENTAL_INCOME_CATEGORY))
        .map(operation => ({ ...operation, month: monthPaid(operation.date.slice(0, 10), tenancy) }))
        .sort((a, b) => a.date.localeCompare(b.date));

    const current = today.slice(0, 7);
    const oldest = shiftMonth(current, 1 - months);
    // Without a lease date, the first rent seen says when the letting began: earlier months are not missing
    const began = tenancy.leaseStart?.slice(0, 7) ?? payments[0]?.month ?? current;
    const left = decisions.filter(item => item.instrumentId === instrumentId && item.decision === 'tenant_left' && item.month >= began).map(({ month }) => month).sort()[0];
    const ends = [current, tenancy.leaseEnd?.slice(0, 7), left].filter((month): month is string => Boolean(month)).sort()[0];

    const result: RentMonth[] = [];
    for (let month = began > oldest ? began : oldest; month <= ends; month = shiftMonth(month, 1)) {
        const expected = round2(full * coveredShare(month, tenancy));
        if (expected <= 0) continue;
        const candidates = payments.filter(payment => payment.month === month && !used.has(payment.id));
        const matches = words ? candidates : rentAmong(candidates, expected);
        for (const { id } of matches) used.add(id);
        const received = round2(matches.reduce((sum, { amount }) => sum + amount, 0));
        const dueDate = dueDateOf(month, tenancy);
        const lastDay = shiftDays(dueDate, GRACE_DAYS);
        if (received === 0 && coverage && lastDay < coverage.start) continue;
        const answer = decisions.find(item => item.instrumentId === instrumentId && item.month === month)?.decision;
        const late = (coverage && coverage.end < today ? coverage.end : today) > lastDay;
        const status: RentStatus = received >= expected * (1 - TOLERANCE) ? 'received' : answer ?? (received > 0 ? 'partial' : late ? 'missing' : 'expected');
        result.push({ month, dueDate, expected, received, status, operationIds: matches.map(({ id }) => id) });
    }
    return result;
}

/** Without words to follow: the payment of the right amount, else the parts that do not go beyond it. */
function rentAmong<T extends { amount: number }>(candidates: readonly T[], expected: number): T[] {
    const whole = candidates.find(({ amount }) => Math.abs(amount - expected) <= expected * TOLERANCE);
    if (whole) return [whole];
    const parts: T[] = [];
    let total = 0;
    for (const candidate of candidates) {
        if (total + candidate.amount > expected * (1 + TOLERANCE)) continue;
        parts.push(candidate);
        total += candidate.amount;
    }
    return parts;
}

export interface RentIncome {
    /** What the property brings in a month: the average of the rents received, else what the lease or the nights promise */
    monthly: number;
    origin: 'bank' | 'estimate';
    receivedTotal: number;
    /** Rents due so far, those set aside left out */
    expectedTotal: number;
    monthsReceived: number;
}

export function rentIncome(property: RentedProperty, months: readonly RentMonth[]): RentIncome {
    const paid = months.filter(({ received }) => received > 0);
    const receivedTotal = round2(paid.reduce((sum, { received }) => sum + received, 0));
    const expectedTotal = round2(months.filter(({ status }) => status !== 'expected' && status !== 'ignored').reduce((sum, { expected }) => sum + expected, 0));
    const { nightlyRate = 0, occupancyPercent = 0 } = property.tenancy;
    const nights = round2((nightlyRate * (occupancyPercent / 100) * 365 / 12) * property.share);
    return {
        monthly: paid.length > 0 ? round2(receivedTotal / paid.length) : monthlyDue(property) || nights,
        origin: paid.length > 0 ? 'bank' : 'estimate',
        receivedTotal,
        expectedTotal,
        monthsReceived: paid.length,
    };
}

/** Average of a month for income without a due day (nights, SCPI), over the months looked at, twelve at most. */
export function averageIncome(payments: ReadonlyArray<Pick<RentOperation, 'amount'>>, since: string, today: string): RentIncome | null {
    if (payments.length === 0) return null;
    const span = (Number(today.slice(0, 4)) - Number(since.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(since.slice(5, 7)) + 1;
    const receivedTotal = round2(payments.reduce((sum, { amount }) => sum + amount, 0));
    return { monthly: round2(receivedTotal / Math.min(DEFAULT_MONTHS, Math.max(1, span))), origin: 'bank', receivedTotal, expectedTotal: 0, monthsReceived: payments.length };
}

/** First day of the months looked at. */
export const trackedSince = (today: string): string => `${shiftMonth(today.slice(0, 7), 1 - DEFAULT_MONTHS)}-01`;

export interface PropertyBalance {
    rent: number;
    /** The user's share of the monthly payments of its loans, insurance included */
    loanPayment: number;
    /** Recurring costs of a month: management, insurance, property tax, condominium */
    costs: number;
    /** What the user adds each month; below zero, what is left to them */
    effort: number;
    /** Rent over loan payment, in percent; null without a loan */
    selfFinancing: number | null;
    /** The rent pays the loan and the costs */
    paysForItself: boolean;
}

export function propertyBalance({ rent, loanPayment, costs }: Pick<PropertyBalance, 'rent' | 'loanPayment' | 'costs'>): PropertyBalance {
    const effort = round2(loanPayment + costs - rent);
    return {
        rent: round2(rent),
        loanPayment: round2(loanPayment),
        costs: round2(costs),
        effort,
        selfFinancing: loanPayment > 0 ? Math.round((rent / loanPayment) * 1000) / 10 : null,
        paysForItself: effort <= 0,
    };
}

export interface ScpiIncome {
    monthly: number;
    /** False when the income stays in a life insurance contract, or goes to the usufructuary */
    paidOut: boolean;
    /** First day the parts bring an income */
    startsAt: string;
}

/** What SCPI parts bring in a month, from their distribution rate; null when the price or the rate is unknown. */
export function scpiIncome({ scpi, parts, boughtAt, today }: { scpi: ScpiFacts; parts: number; boughtAt: string; today: string }): ScpiIncome | null {
    const { subscriptionPrice, distributionRatePercent, entitlementMonths = 0, holding } = scpi;
    if (!subscriptionPrice || distributionRatePercent === undefined) return null;
    const start = shiftMonth(boughtAt.slice(0, 7), entitlementMonths);
    const startsAt = `${start}-${String(Math.min(Number(boughtAt.slice(8, 10)), daysIn(start))).padStart(2, '0')}`;
    const earns = holding !== 'bare_ownership' && today >= startsAt;
    return {
        monthly: earns ? round2((parts * subscriptionPrice * distributionRatePercent) / 1200) : 0,
        paidOut: holding !== 'bare_ownership' && holding !== 'life_insurance',
        startsAt,
    };
}
