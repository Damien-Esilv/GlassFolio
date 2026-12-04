/**
 * Loans and liabilities (Epic E09, TGLA-034, TGLA-289): storage, validation, events and net worth.
 * Schedules come from the pure engine in ./amortization.
 */

import type { EarlyRepaymentMode, Liability, MarketRate, LiabilityEvent, LiabilityKind, NewLiabilityEvent, ScheduleSummary } from '../../types/liabilities';
import { LIABILITY_KINDS } from '../../types/liabilities';
import { db, delay } from '../db';
import { currencyService } from '../currencyService';
import type { RecurringSeries } from '../../types/cashflow';
import { loanSuggestions, matchPayments, type PaymentStatus } from './cashflowLink';
import { annualPercentageRate, buildSchedule, earlyRepaymentPenalty, nextPayment, paymentDate, remainingAt } from './amortization';

export type LiabilityError =
    | 'invalid_name'
    | 'invalid_kind'
    | 'invalid_principal'
    | 'invalid_rate'
    | 'invalid_duration'
    | 'invalid_date'
    | 'invalid_share'
    | 'invalid_event'
    | 'not_found';

export type LiabilityResult<T> = { success: true; value: T } | { success: false; error: LiabilityError };

export type LiabilityInput = Omit<Liability, 'id' | 'ownerId' | 'events' | 'createdAt' | 'updatedAt'> & { events?: LiabilityEvent[] };

export interface LiabilityOverview {
    liability: Liability;
    /** Capital due today, whole loan and the user's share */
    remaining: number;
    remainingShare: number;
    monthlyPayment: number;
    nextPaymentDate: string | null;
    endDate: string;
    apr: number | null;
    totalCost: number;
}

export interface NetWorthSummary {
    currency: string;
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
    /** Net equity of each asset a loan is linked to: value × 1 − share of the capital due */
    linkedEquity: Array<{ instrumentId: string; assetValue: number; debt: number; equity: number }>;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const today = (): string => new Date().toISOString().slice(0, 10);
const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function validate(input: LiabilityInput): LiabilityError | null {
    if (!input.name?.trim() || input.name.length > 140) return 'invalid_name';
    if (!LIABILITY_KINDS.includes(input.kind as LiabilityKind)) return 'invalid_kind';
    if (!finite(input.principal) || input.principal <= 0) return 'invalid_principal';
    if (!finite(input.annualRate) || input.annualRate < 0 || input.annualRate > 30) return 'invalid_rate';
    if (!Number.isInteger(input.durationMonths) || input.durationMonths < 1 || input.durationMonths > 600) return 'invalid_duration';
    if ((input.deferralMonths ?? 0) < 0 || (input.deferralMonths ?? 0) >= input.durationMonths) return 'invalid_duration';
    if (!ISO_DAY.test(input.startDate) || Number.isNaN(new Date(input.startDate).getTime())) return 'invalid_date';
    if (!finite(input.share) || input.share <= 0 || input.share > 1) return 'invalid_share';
    for (const event of input.events ?? []) if (validateEvent(event)) return 'invalid_event';
    return null;
}

function validateEvent(event: LiabilityEvent): LiabilityError | null {
    if (!ISO_DAY.test(event.date)) return 'invalid_event';
    if (event.type === 'rate' && (!finite(event.annualRate) || event.annualRate < 0 || event.annualRate > 30)) return 'invalid_event';
    if (event.type === 'early_repayment' && event.mode !== 'full' && (!finite(event.amount) || event.amount <= 0)) return 'invalid_event';
    return null;
}

/** Capital due at a date: the bank's last figure once read (TGLA-288), else the schedule's. */
export function capitalDue(liability: Liability, on: string, schedule: ScheduleSummary = buildSchedule(liability)): number {
    if (liability.syncedRemaining !== undefined && liability.syncedAt && on >= liability.syncedAt.slice(0, 10)) return liability.syncedRemaining;
    return remainingAt(liability, on, schedule);
}

export function overviewOf(liability: Liability, on: string = today()): LiabilityOverview {
    const schedule = buildSchedule(liability);
    const remaining = capitalDue(liability, on, schedule);
    const next = nextPayment(schedule, on);
    return {
        liability,
        remaining,
        remainingShare: Math.round(remaining * liability.share * 100) / 100,
        monthlyPayment: next ? next.payment + next.insurance : 0,
        nextPaymentDate: next?.date ?? null,
        endDate: schedule.endDate,
        apr: annualPercentageRate(liability, schedule),
        totalCost: schedule.totalCost,
    };
}

export interface EarlyRepaymentSimulation {
    penalty: number;
    paymentBefore: number;
    paymentAfter: number;
    endDateBefore: string;
    endDateAfter: string;
    interestSaved: number;
    /** Interest saved minus the penalty */
    netGain: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** What an early repayment would change, without saving it (TGLA-291). */
export function simulateEarlyRepayment(loan: Liability, amount: number, date: string, mode: EarlyRepaymentMode): EarlyRepaymentSimulation {
    const before = buildSchedule(loan);
    const after = buildSchedule({ ...loan, events: [...loan.events, { id: 'simulation', date, type: 'early_repayment', amount, mode }] });
    const due = remainingAt(loan, date, before);
    const firstPaymentAfter = (rows: ScheduleSummary['rows']): number => rows.find(row => row.date > date && row.payment > 0)?.payment ?? 0;
    const penalty = earlyRepaymentPenalty(mode === 'full' ? due : Math.min(amount, due), due, loan.annualRate);
    const interestSaved = round2(before.totalInterest - after.totalInterest);
    return {
        penalty,
        paymentBefore: firstPaymentAfter(before.rows),
        paymentAfter: firstPaymentAfter(after.rows),
        endDateBefore: before.endDate,
        endDateAfter: after.endDate,
        interestSaved,
        netGain: round2(interestSaved - penalty),
    };
}

/** Monthly payments (the user's share, insurance included) over net monthly income, in percent; null without income. */
export function debtRatio(overviews: LiabilityOverview[], monthlyIncome: number): number | null {
    if (!finite(monthlyIncome) || monthlyIncome <= 0) return null;
    const payments = overviews.reduce((sum, item) => sum + item.monthlyPayment * item.liability.share, 0);
    return Math.round((payments / monthlyIncome) * 1000) / 10;
}

/** The user's share of the capital due at each month end, from `from` for `months` months (the debt curve). */
export function debtCurve(liabilities: Liability[], from: string, months: number): Array<{ date: string; debt: number }> {
    const schedules = liabilities.map(item => ({ item, schedule: buildSchedule(item) }));
    const points: Array<{ date: string; debt: number }> = [];
    for (let index = 0; index <= months; index += 1) {
        const date = paymentDate(from, index);
        const debt = schedules.reduce((sum, { item, schedule }) => sum + remainingAt(item, date, schedule) * item.share, 0);
        points.push({ date, debt: round2(debt) });
    }
    return points;
}

export const liabilityService = {
    async list(): Promise<LiabilityOverview[]> {
        await delay(150);
        return db.getLiabilities().map(item => overviewOf(item));
    },

    get(id: string): Liability | undefined {
        return db.getLiabilities().find(item => item.id === id);
    },

    async getSchedule(id: string): Promise<LiabilityResult<ScheduleSummary>> {
        await delay(100);
        const liability = this.get(id);
        if (!liability) return { success: false, error: 'not_found' };
        return { success: true, value: buildSchedule(liability) };
    },

    async create(input: LiabilityInput): Promise<LiabilityResult<Liability>> {
        await delay(200);
        const error = validate(input);
        if (error) return { success: false, error };
        const now = new Date().toISOString();
        const liability: Liability = {
            ...input,
            name: input.name.trim(),
            currency: (input.currency || 'EUR').toUpperCase(),
            startDate: input.startDate.slice(0, 10),
            events: input.events ?? [],
            id: newId('liab'),
            ownerId: 'local',
            createdAt: now,
            updatedAt: now,
        };
        db.saveLiabilities([...db.getLiabilities(), liability]);
        return { success: true, value: liability };
    },

    /** Changes the loan's base terms (a mistake at creation). Changes from a date go through addEvent. */
    async update(id: string, patch: Partial<LiabilityInput>): Promise<LiabilityResult<Liability>> {
        await delay(200);
        const current = this.get(id);
        if (!current) return { success: false, error: 'not_found' };
        const next: Liability = { ...current, ...patch, events: patch.events ?? current.events, updatedAt: new Date().toISOString() };
        const error = validate(next);
        if (error) return { success: false, error };
        db.saveLiabilities(db.getLiabilities().map(item => (item.id === id ? next : item)));
        return { success: true, value: next };
    },

    /** A change from a date (rate, insurance, early repayment): the months before stay as they were. */
    async addEvent(id: string, event: NewLiabilityEvent): Promise<LiabilityResult<Liability>> {
        const full = { ...event, id: newId('evt') } as LiabilityEvent;
        if (validateEvent(full)) return { success: false, error: 'invalid_event' };
        const current = this.get(id);
        if (!current) return { success: false, error: 'not_found' };
        return this.update(id, { events: [...current.events, full] });
    },

    async removeEvent(id: string, eventId: string): Promise<LiabilityResult<Liability>> {
        const current = this.get(id);
        if (!current) return { success: false, error: 'not_found' };
        return this.update(id, { events: current.events.filter(item => item.id !== eventId) });
    },

    async remove(id: string): Promise<LiabilityResult<true>> {
        await delay(150);
        const list = db.getLiabilities();
        if (!list.some(item => item.id === id)) return { success: false, error: 'not_found' };
        db.saveLiabilities(list.filter(item => item.id !== id));
        return { success: true, value: true };
    },

    async getMonthlyIncome(): Promise<number | null> {
        await delay(50);
        return db.getLiabilitySettings().monthlyIncome;
    },

    async setMonthlyIncome(income: number | null): Promise<void> {
        await delay(50);
        db.saveLiabilitySettings({ ...db.getLiabilitySettings(), monthlyIncome: income !== null && Number.isFinite(income) && income > 0 ? income : null });
    },

    /** Paid or missing, for each payment due by today, from the bank operations of the payment account (TGLA-290). */
    async getPaymentStatus(id: string, on: string = today()): Promise<Map<number, PaymentStatus>> {
        const loan = this.get(id);
        if (!loan) return new Map();
        const { cashflowService } = await import('../cashflow/cashflowService');
        const schedule = buildSchedule(loan);
        const first = schedule.rows[0]?.date ?? on;
        const operations = await cashflowService.listOperations({ currency: loan.currency, start: paymentDate(first, -1), ...(loan.paymentAccountId ? { accountIds: [loan.paymentAccountId] } : {}) });
        return matchPayments(loan, schedule.rows, operations, on);
    },

    /** Monthly debits that look like a loan with no loan behind them (TGLA-290). */
    async listSuggestions(currency: string = 'EUR'): Promise<RecurringSeries[]> {
        const { cashflowService } = await import('../cashflow/cashflowService');
        const series = await cashflowService.getRecurringSeries(currency);
        const loans = db.getLiabilities().map(item => overviewOf(item));
        return loanSuggestions(series, loans, db.getLiabilitySettings().dismissedSuggestions);
    },

    /** Market rate of the rate watch: the ECB's latest monthly figure (refreshed on demand), else the user's. */
    async getMarketRate(refresh: boolean = false): Promise<MarketRate | null> {
        await delay(50);
        const stored = db.getLiabilitySettings().marketRate;
        if (stored && !refresh) return stored;
        const { fetchEcbMortgageRate } = await import('./rateWatch');
        const fetched = await fetchEcbMortgageRate();
        if (!fetched) return stored ?? null;
        db.saveLiabilitySettings({ ...db.getLiabilitySettings(), marketRate: fetched });
        return fetched;
    },

    /** A rate the user saw offered: it replaces the ECB figure until the next refresh. */
    async setManualMarketRate(value: number): Promise<MarketRate | null> {
        await delay(50);
        if (!finite(value) || value < 0 || value > 30) return null;
        const marketRate: MarketRate = { value, period: today(), source: 'manual' };
        db.saveLiabilitySettings({ ...db.getLiabilitySettings(), marketRate });
        return marketRate;
    },

    /** "Not a loan": the suggestion does not come back. */
    async dismissSuggestion(key: string): Promise<void> {
        await delay(50);
        const settings = db.getLiabilitySettings();
        if (!settings.dismissedSuggestions.includes(key)) db.saveLiabilitySettings({ ...settings, dismissedSuggestions: [...settings.dismissedSuggestions, key] });
    },

    /** Assets (positions) minus the user's share of the capital due, in the base currency. */
    async getNetWorth(baseCurrency: string = 'EUR', on: string = today()): Promise<NetWorthSummary> {
        await delay(150);
        const positions = db.getPositions();
        const liabilities = db.getLiabilities();
        const currencies = [...new Set([...positions.map(p => p.currency || 'EUR'), ...liabilities.map(l => l.currency)])];
        const rates = await currencyService.getExchangeRates(currencies, baseCurrency);
        const toBase = (amount: number, currency: string): number => currencyService.convertAmount(amount, currency || 'EUR', baseCurrency, rates);

        const valueByInstrument = new Map<string, number>();
        let totalAssets = 0;
        for (const position of positions) {
            const value = toBase(position.marketValue, position.currency);
            totalAssets += value;
            const key = position.instrumentId;
            if (key) valueByInstrument.set(key, (valueByInstrument.get(key) ?? 0) + value);
        }
        let totalLiabilities = 0;
        const debtByInstrument = new Map<string, number>();
        for (const liability of liabilities) {
            const debt = toBase(capitalDue(liability, on) * liability.share, liability.currency);
            totalLiabilities += debt;
            if (liability.linkedInstrumentId) debtByInstrument.set(liability.linkedInstrumentId, (debtByInstrument.get(liability.linkedInstrumentId) ?? 0) + debt);
        }
        const r = (value: number): number => Math.round(value * 100) / 100;
        return {
            currency: baseCurrency,
            totalAssets: r(totalAssets),
            totalLiabilities: r(totalLiabilities),
            netWorth: r(totalAssets - totalLiabilities),
            linkedEquity: [...debtByInstrument.entries()].map(([instrumentId, debt]) => {
                const assetValue = valueByInstrument.get(instrumentId) ?? 0;
                return { instrumentId, assetValue: r(assetValue), debt: r(debt), equity: r(assetValue - debt) };
            }),
        };
    },
};
