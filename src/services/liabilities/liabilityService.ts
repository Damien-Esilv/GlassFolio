/**
 * Loans and liabilities (Epic E09, TGLA-034, TGLA-289): storage, validation, events and net worth.
 * Schedules come from the pure engine in ./amortization.
 */

import type { EarlyRepaymentMode, InsuranceMode, Liability, LiabilityInsurance, MarketRate, LiabilityEvent, LiabilityKind, NewLiabilityEvent, ScheduleSummary } from '../../types/liabilities';
import { LIABILITY_KINDS } from '../../types/liabilities';
import { db, delay } from '../db';
import { currencyService } from '../currencyService';
import type { CashflowMonth, RecurringSeries } from '../../types/cashflow';
import { loanSuggestions, matchPayments, type PaymentStatus } from './cashflowLink';
import { annualPercentageRate, buildSchedule, nextPayment, paymentDate, remainingAt } from './amortization';

export type LiabilityError =
    | 'invalid_name'
    | 'invalid_kind'
    | 'invalid_principal'
    | 'invalid_rate'
    | 'invalid_duration'
    | 'invalid_date'
    | 'invalid_share'
    | 'invalid_event'
    | 'invalid_insurance'
    | 'not_found';

export type LiabilityResult<T> = { success: true; value: T } | { success: false; error: LiabilityError };

export type LiabilityInput = Omit<Liability, 'id' | 'ownerId' | 'events' | 'createdAt' | 'updatedAt'> & { events?: LiabilityEvent[] };

export interface LiabilityOverview {
    liability: Liability;
    /** Capital due today, whole loan and the user's share */
    remaining: number;
    remainingShare: number;
    /** Next debit, insurance included, then its two parts (the premium is not debt, it is shown apart) */
    monthlyPayment: number;
    installment: number;
    insurancePremium: number;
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
    linkedEquity: Array<{
        instrumentId: string;
        assetValue: number;
        debt: number;
        equity: number;
        /** The user's share of the capital borrowed for it, and how much of it is paid back (0–1, TGLA-300) */
        borrowed: number;
        repaidShare: number;
    }>;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const today = (): string => new Date().toISOString().slice(0, 10);
/** The ECB series is monthly: a weekly read is enough to catch each new figure. */
export const MARKET_RATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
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
    if (input.insurance && !validInsurance(input.insurance)) return 'invalid_insurance';
    for (const event of input.events ?? []) if (validateEvent(event)) return 'invalid_event';
    return null;
}

function validateEvent(event: LiabilityEvent): LiabilityError | null {
    if (!ISO_DAY.test(event.date)) return 'invalid_event';
    if (event.type === 'rate' && (!finite(event.annualRate) || event.annualRate < 0 || event.annualRate > 30)) return 'invalid_event';
    if (event.type === 'early_repayment' && event.mode !== 'full' && (!finite(event.amount) || event.amount <= 0)) return 'invalid_event';
    if (event.type === 'early_repayment' && event.penalty !== undefined && (!finite(event.penalty) || event.penalty < 0)) return 'invalid_event';
    if (event.type === 'insurance' && event.insurance && !validInsurance(event.insurance)) return 'invalid_insurance';
    return null;
}

const INSURANCE_MODES: readonly InsuranceMode[] = ['initial', 'remaining', 'fixed'];

/** A rate for the two percentage modes (0 to 10 % a year), an amount for the fixed one, a short insurer name. */
function validInsurance(insurance: LiabilityInsurance): boolean {
    if (!INSURANCE_MODES.includes(insurance.mode)) return false;
    if (insurance.mode === 'fixed' ? !finite(insurance.monthlyAmount) || insurance.monthlyAmount < 0 : !finite(insurance.annualRate) || insurance.annualRate < 0 || insurance.annualRate > 10) return false;
    if (insurance.insurer !== undefined && (typeof insurance.insurer !== 'string' || insurance.insurer.length > 140)) return false;
    return true;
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
        installment: next?.payment ?? 0,
        insurancePremium: next?.insurance ?? 0,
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

/**
 * What an early repayment would change, without saving it (TGLA-291). The penalty is the legal maximum for the loan
 * kind unless `penalty` gives the amount the lender actually charges (0 when the contract waives it).
 */
export function simulateEarlyRepayment(loan: Liability, amount: number, date: string, mode: EarlyRepaymentMode, penalty?: number): EarlyRepaymentSimulation {
    const before = buildSchedule(loan);
    const simulated = { id: 'simulation', date, type: 'early_repayment' as const, amount, mode, ...(penalty !== undefined && Number.isFinite(penalty) ? { penalty } : {}) };
    const after = buildSchedule({ ...loan, events: [...loan.events, simulated] });
    const firstPaymentAfter = (rows: ScheduleSummary['rows']): number => rows.find(row => row.date > date && row.payment > 0)?.payment ?? 0;
    // Penalty of the simulated repayment only: the month it lands in, minus what that month already carried
    const landing = after.rows.find(row => row.date >= date.slice(0, 10));
    const already = landing ? before.rows.find(row => row.index === landing.index)?.penalty ?? 0 : 0;
    const charged = round2(Math.max(0, (landing?.penalty ?? 0) - already));
    const interestSaved = round2(before.totalInterest - after.totalInterest);
    return {
        penalty: charged,
        paymentBefore: firstPaymentAfter(before.rows),
        paymentAfter: firstPaymentAfter(after.rows),
        endDateBefore: before.endDate,
        endDateAfter: after.endDate,
        interestSaved,
        netGain: round2(interestSaved - charged),
    };
}

/** Monthly payments (the user's share, insurance included) over net monthly income, in percent; null without income. */
/** Share of a borrowed amount paid back, 0–1: 0 while all is due, 1 once repaid (TGLA-300). */
export function repaidShareOf(borrowed: number, due: number): number {
    if (!(borrowed > 0)) return 0;
    return Math.round(Math.min(1, Math.max(0, 1 - due / borrowed)) * 1000) / 1000;
}

/** Share of all the capital borrowed (the user's share) already paid back. */
export function repaidShare(overviews: LiabilityOverview[]): number {
    const borrowed = overviews.reduce((sum, item) => sum + item.liability.principal * item.liability.share, 0);
    const due = overviews.reduce((sum, item) => sum + item.remainingShare, 0);
    return repaidShareOf(borrowed, due);
}

/** Converts an amount in a loan's currency to the display currency; the identity when every loan is in it. */
export type ToDisplay = (amount: number, currency: string) => number;
const sameCurrency: ToDisplay = amount => amount;

/** The user's share of the monthly payments, in the display currency. */
export function monthlyPayments(overviews: LiabilityOverview[], toDisplay: ToDisplay = sameCurrency): number {
    return overviews.reduce((sum, item) => sum + toDisplay(item.monthlyPayment * item.liability.share, item.liability.currency), 0);
}

/** Average of a month of the cash flow */
export interface CashflowIncome {
    /** Everything but the rents */
    other: number;
    rents: number;
}

export function debtRatio(overviews: LiabilityOverview[], monthlyIncome: number, toDisplay: ToDisplay = sameCurrency): number | null {
    if (!finite(monthlyIncome) || monthlyIncome <= 0) return null;
    const payments = monthlyPayments(overviews, toDisplay);
    return Math.round((payments / monthlyIncome) * 1000) / 10;
}

/** Part of the rents French banks usually count as income: a habit of theirs, not a rule. */
export const BANK_RENT_SHARE = 0.7;

/** Loan payments over the income, rents apart and counted at `BANK_RENT_SHARE`. */
export const bankDebtRatio = (overviews: LiabilityOverview[], otherIncome: number, rents: number, toDisplay: ToDisplay = sameCurrency): number | null =>
    debtRatio(overviews, otherIncome + Math.max(0, rents) * BANK_RENT_SHARE, toDisplay);

/** The user's share of the capital due at each month end, from `from` for `months` months (the debt curve). */
export function debtCurve(liabilities: Liability[], from: string, months: number, toDisplay: ToDisplay = sameCurrency): Array<{ date: string; debt: number }> {
    const schedules = liabilities.map(item => ({ item, schedule: buildSchedule(item) }));
    const points: Array<{ date: string; debt: number }> = [];
    for (let index = 0; index <= months; index += 1) {
        const date = paymentDate(from, index);
        const debt = schedules.reduce((sum, { item, schedule }) => sum + toDisplay(remainingAt(item, date, schedule) * item.share, item.currency), 0);
        points.push({ date, debt: round2(debt) });
    }
    return points;
}

export interface PaymentBreakdownPoint {
    year: number;
    /** Average monthly amount of the year, for each part of the payment (share held, display currency) */
    principal: number;
    interest: number;
    insurance: number;
}

/**
 * What the monthly payments are made of, year by year (TGLA-332): capital repaid, interest and borrower insurance,
 * summed over every loan and averaged over the months of the year that carry a payment. Early repayments and
 * penalties are not monthly payments and are left out.
 */
export function paymentBreakdown(liabilities: Liability[], toDisplay: ToDisplay = sameCurrency): PaymentBreakdownPoint[] {
    const years = new Map<number, { principal: number; interest: number; insurance: number; months: Set<string> }>();
    for (const item of liabilities) {
        for (const row of buildSchedule(item).rows) {
            if (row.payment <= 0 && row.insurance <= 0) continue;
            const year = Number(row.date.slice(0, 4));
            const entry = years.get(year) ?? { principal: 0, interest: 0, insurance: 0, months: new Set<string>() };
            entry.principal += toDisplay(Math.max(0, row.principal) * item.share, item.currency);
            entry.interest += toDisplay(row.interest * item.share, item.currency);
            entry.insurance += toDisplay(row.insurance * item.share, item.currency);
            entry.months.add(row.date.slice(0, 7));
            years.set(year, entry);
        }
    }
    return [...years.entries()]
        .sort(([a], [b]) => a - b)
        .map(([year, entry]) => {
            const months = Math.max(1, entry.months.size);
            return { year, principal: round2(entry.principal / months), interest: round2(entry.interest / months), insurance: round2(entry.insurance / months) };
        });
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

    /** The asset a loan financed, chosen or changed after its creation, from the loan or from the asset; null for none. */
    async linkToAsset(id: string, instrumentId: string | null): Promise<LiabilityResult<Liability>> {
        if (instrumentId !== null && !db.getInstruments().some(item => item.id === instrumentId)) return { success: false, error: 'not_found' };
        return this.update(id, { linkedInstrumentId: instrumentId ?? undefined });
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

    /**
     * Paid or missing, for each payment due by today, from the bank operations of the payment accounts (TGLA-290).
     * Every loan is matched in the same pass, oldest first, so a debit already paying one loan is not counted for another.
     */
    async getPaymentStatus(id: string, on: string = today()): Promise<Map<number, PaymentStatus>> {
        const loan = this.get(id);
        if (!loan) return new Map();
        const { cashflowService } = await import('../cashflow/cashflowService');
        const loans = db.getLiabilities().filter(item => item.currency === loan.currency).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        const schedules = new Map(loans.map(item => [item.id, buildSchedule(item)]));
        const first = loans.map(item => schedules.get(item.id)?.rows[0]?.date ?? on).sort()[0] ?? on;
        // The premium of a delegated insurance may leave from another account than the installment
        const accountIds = loans.every(item => item.paymentAccountId)
            ? [...new Set(loans.flatMap(item => [item.paymentAccountId as string, ...(schedules.get(item.id)?.rows ?? []).flatMap(row => (row.insuranceAccountId ? [row.insuranceAccountId] : []))]))]
            : null;
        const operations = await cashflowService.listOperations({ currency: loan.currency, start: paymentDate(first, -1), ...(accountIds ? { accountIds } : {}) });
        const used = new Set<string>();
        let result = new Map<number, PaymentStatus>();
        for (const item of loans) {
            const statuses = matchPayments(item, schedules.get(item.id)?.rows ?? [], operations, on, used);
            if (item.id === id) result = statuses;
        }
        return result;
    },

    /** Monthly debits that look like a loan with no loan behind them (TGLA-290). */
    async listSuggestions(currency: string = 'EUR'): Promise<RecurringSeries[]> {
        const { cashflowService } = await import('../cashflow/cashflowService');
        const series = await cashflowService.getRecurringSeries(currency);
        const loans = db.getLiabilities().map(item => overviewOf(item));
        return loanSuggestions(series, loans, db.getLiabilitySettings().dismissedSuggestions);
    },

    /** Market rate of the rate watch: the ECB's latest monthly figure (refreshed on demand), else the user's. */
    /**
     * The market rate, read again from the ECB on its own once the stored figure is a week old (the series is
     * monthly), so the page needs no refresh button. A rate the user typed stays until they clear it.
     */
    /** Converter from each loan's currency to `baseCurrency`, with today's exchange rates. */
    async getConverter(baseCurrency: string = 'EUR'): Promise<ToDisplay> {
        const currencies = [...new Set(db.getLiabilities().map(item => item.currency).filter(currency => currency !== baseCurrency))];
        if (!currencies.length) return sameCurrency;
        const rates = await currencyService.getExchangeRates(currencies, baseCurrency);
        return (amount, currency) => (currency === baseCurrency ? amount : currencyService.convertAmount(amount, currency, baseCurrency, rates));
    },

    async getMarketRate(refresh: boolean = false, nowIso: string = new Date().toISOString()): Promise<MarketRate | null> {
        await delay(50);
        const stored = db.getLiabilitySettings().marketRate;
        if (stored?.source === 'manual' && !refresh) return stored;
        const fresh = stored?.checkedAt && Date.parse(nowIso) - Date.parse(stored.checkedAt) < MARKET_RATE_MAX_AGE_MS;
        if (stored && fresh && !refresh) return stored;
        const { fetchEcbMortgageRate } = await import('./rateWatch');
        const fetched = await fetchEcbMortgageRate();
        if (!fetched) return stored ?? null;
        const marketRate: MarketRate = { ...fetched, checkedAt: nowIso };
        db.saveLiabilitySettings({ ...db.getLiabilitySettings(), marketRate });
        return marketRate;
    },

    /** Back to the ECB figure after a rate typed by hand. */
    async clearManualMarketRate(): Promise<MarketRate | null> {
        const settings = db.getLiabilitySettings();
        if (settings.marketRate?.source === 'manual') db.saveLiabilitySettings({ ...settings, marketRate: undefined });
        return this.getMarketRate(true);
    },

    /**
     * Net monthly income from the cash flow: the average of the last three complete months with income
     * (null without bank operations), its rents apart. The debt ratio uses it unless the user typed an income.
     */
    async getCashflowIncome(currency: string = 'EUR', on: string = today()): Promise<CashflowIncome | null> {
        const { cashflowService } = await import('../cashflow/cashflowService');
        const [year, month] = on.slice(0, 7).split('-').map(Number);
        const previous = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
        try {
            const summary = await cashflowService.getSummary({ preset: '6m', month: previous, currency });
            const months = summary.months.filter(item => item.income > 0).slice(-3);
            if (!months.length) return null;
            const average = (of: (item: CashflowMonth) => number): number => Math.round(months.reduce((sum, item) => sum + of(item), 0) / months.length);
            return { other: average(({ income, rentalIncome }) => income - rentalIncome), rents: average(({ rentalIncome }) => rentalIncome) };
        } catch {
            return null;
        }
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
        const borrowedByInstrument = new Map<string, number>();
        for (const liability of liabilities) {
            const debt = toBase(capitalDue(liability, on) * liability.share, liability.currency);
            totalLiabilities += debt;
            const key = liability.linkedInstrumentId;
            if (key) {
                debtByInstrument.set(key, (debtByInstrument.get(key) ?? 0) + debt);
                borrowedByInstrument.set(key, (borrowedByInstrument.get(key) ?? 0) + toBase(liability.principal * liability.share, liability.currency));
            }
        }
        const r = (value: number): number => Math.round(value * 100) / 100;
        return {
            currency: baseCurrency,
            totalAssets: r(totalAssets),
            totalLiabilities: r(totalLiabilities),
            netWorth: r(totalAssets - totalLiabilities),
            linkedEquity: [...debtByInstrument.entries()].map(([instrumentId, debt]) => {
                const assetValue = valueByInstrument.get(instrumentId) ?? 0;
                const borrowed = borrowedByInstrument.get(instrumentId) ?? 0;
                return { instrumentId, assetValue: r(assetValue), debt: r(debt), equity: r(assetValue - debt), borrowed: r(borrowed), repaidShare: repaidShareOf(borrowed, debt) };
            }),
        };
    },
};
