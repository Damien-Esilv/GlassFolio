/**
 * Let properties and SCPI parts of the portfolio (Epic E57) with what the bank shows for them, the loans linked to them
 * and their recurring costs. The answers about a rent that did not come are kept encrypted in `glassfolio_rent_decisions`.
 */
import type { Instrument, PropertyLetting, PropertyNature, PropertyTenancy, PropertyUse, ScpiFacts } from '../../types';
import { cashflowService } from '../cashflow/cashflowService';
import { containsWords, normalizeText } from '../cashflow/text';
import { db, delay } from '../db';
import { instrumentService } from '../instrumentService';
import { liabilityService } from '../liabilities/liabilityService';
import { appStorage } from '../storage/appStorage';
import { isLet, realEstateDetailsOf } from './realEstate';
import {
    averageIncome, propertyBalance, RENT_DECISIONS, RENTAL_INCOME_CATEGORY, rentIncome, rentMonths, scpiIncome, trackedSince,
    type PropertyBalance, type RentDecision, type RentIncome, type RentMonth, type RentOperation,
} from './rentTracking';
import { localDay } from './valuationHistory';

export const RENT_DECISIONS_KEY = 'glassfolio_rent_decisions';

export interface PropertyLoan {
    id: string;
    name: string;
    /** The user's share, insurance included, in the property's currency */
    monthlyPayment: number;
    remaining: number;
}

export interface RentedAsset {
    instrumentId: string;
    name: string;
    currency: string;
    nature: PropertyNature;
    use?: PropertyUse;
    letting?: PropertyLetting;
    /** Share of the property held, or number of SCPI parts */
    share: number;
    tenancy?: PropertyTenancy;
    scpi?: ScpiFacts;
    /** Month by month, for a rent due every month */
    months: RentMonth[];
    /** Null when nothing says what it brings in */
    income: RentIncome | null;
    /** False when the income does not reach the user: life insurance, bare ownership */
    paidOut: boolean;
    loans: PropertyLoan[];
    /** Tax year its costs come from */
    costsYear?: string;
    balance: PropertyBalance;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Costs that come back every year; works and what the loan costs are left out */
const RECURRING_COSTS = ['management', 'insurance', 'propertyTax', 'condominium', 'otherCosts'] as const;

function readDecisions(): RentDecision[] {
    try {
        const { items } = JSON.parse(appStorage.getItem(RENT_DECISIONS_KEY) ?? '{}') as { items?: RentDecision[] };
        return Array.isArray(items) ? items.filter(item => typeof item?.instrumentId === 'string' && MONTH.test(item.month) && RENT_DECISIONS.includes(item.decision)) : [];
    } catch {
        return [];
    }
}

const heldQuantities = (): Map<string, number> => {
    const held = new Map<string, number>();
    for (const { instrumentId, quantity } of db.getPositions()) if (instrumentId) held.set(instrumentId, (held.get(instrumentId) ?? 0) + Number(quantity));
    return held;
};

/** Held, and let or made of SCPI parts */
function rentedInstruments(held: ReadonlyMap<string, number>): Instrument[] {
    return db.getInstruments().filter(instrument => {
        const details = realEstateDetailsOf(instrument);
        return (held.get(instrument.id) ?? 0) > 0 && (isLet(details) || details?.nature === 'scpi');
    });
}

const firstPurchase = (instrumentId: string): string | undefined =>
    db.getUnifiedTransactions().filter(tx => tx.instrumentId === instrumentId && tx.type === 'BUY').map(tx => tx.transactionDate.slice(0, 10)).sort()[0];

/** Payments that name the words, taken once */
function takeNamed(operations: readonly RentOperation[], words: string | undefined, used: Set<string>): RentOperation[] {
    const wanted = normalizeText(words ?? '');
    if (!wanted) return [];
    const found = operations.filter(({ id, amount, rawLabel }) => amount > 0 && !used.has(id) && containsWords(normalizeText(rawLabel), wanted));
    for (const { id } of found) used.add(id);
    return found;
}

type Tracked = Pick<RentedAsset, 'months' | 'income' | 'paidOut'>;

/** What the bank shows for each asset of one currency: those named on the statement first, so no payment counts twice. */
async function track(instruments: readonly Instrument[], held: ReadonlyMap<string, number>, currency: string, today: string): Promise<Map<string, Tracked>> {
    const operations: RentOperation[] = (await cashflowService.listOperations({ currency, start: trackedSince(today) }))
        .filter(({ date, excluded }) => !excluded && date.slice(0, 10) <= today)
        .map(({ id, date, amount, rawLabel, categoryId }) => ({ id, date: date.slice(0, 10), amount, rawLabel, categoryId }));
    const days = operations.map(({ date }) => date).sort();
    const coverage = days.length > 0 ? { start: days[0], end: days[days.length - 1] } : null;
    const decisions = readDecisions();
    const used = new Set<string>();
    const result = new Map<string, Tracked>();

    const entries = instruments.flatMap(instrument => {
        const details = realEstateDetailsOf(instrument);
        return details ? [{ id: instrument.id, details, tenancy: details.tenancy ?? {}, share: held.get(instrument.id) ?? 0 }] : [];
    });
    const since = (start: string | undefined): string => (start && coverage && start > coverage.start ? start : coverage?.start ?? today);

    for (const { id, details, share } of entries.filter(({ details: { nature } }) => nature === 'scpi')) {
        const boughtAt = firstPurchase(id) ?? today;
        const estimate = scpiIncome({ scpi: details.scpi ?? {}, parts: share, boughtAt, today });
        const seen = averageIncome(takeNamed(operations, details.scpi?.managementCompany, used), since(boughtAt), today);
        const expected: RentIncome | null = estimate && { monthly: estimate.monthly, origin: 'estimate', receivedTotal: 0, expectedTotal: 0, monthsReceived: 0 };
        result.set(id, { months: [], income: seen ?? expected, paidOut: estimate?.paidOut ?? !['bare_ownership', 'life_insurance'].includes(details.scpi?.holding ?? '') });
    }

    const named = (entry: typeof entries[number]): number => (entry.tenancy.bankLabel ? 0 : 1);
    const byNight = entries.filter(({ details }) => details.nature !== 'scpi' && details.use === 'short_let');
    const byMonth = entries.filter(({ details }) => details.nature !== 'scpi' && details.use === 'long_let').sort((a, b) => named(a) - named(b));
    for (const { id, tenancy } of byNight.filter(entry => named(entry) === 0)) {
        result.set(id, { months: [], income: averageIncome(takeNamed(operations, tenancy.bankLabel, used), since(tenancy.leaseStart), today), paidOut: true });
    }
    for (const { id, tenancy, share } of byMonth) {
        const property = { instrumentId: id, share, tenancy };
        const months = rentMonths({ property, operations, decisions, today, coverage, used });
        result.set(id, { months, income: rentIncome(property, months), paidOut: true });
    }
    for (const { id, tenancy, share } of byNight) {
        // Without a name to follow, what is left of the rents can only be told for the only property let by the night
        const left = result.has(id) || byNight.length > 1 ? [] : operations.filter(operation => operation.amount > 0 && operation.categoryId === RENTAL_INCOME_CATEGORY && !used.has(operation.id));
        const income = result.get(id)?.income ?? averageIncome(left, since(tenancy.leaseStart), today) ?? rentIncome({ instrumentId: id, share, tenancy }, []);
        result.set(id, { months: [], income, paidOut: true });
    }
    return result;
}

/**
 * Yearly costs of the last return recorded for the property, for one month. None for SCPI parts: the company takes its
 * costs off before it pays, so what the bank shows is what is left.
 */
async function monthlyCosts(instrumentId: string, nature: PropertyNature | undefined): Promise<{ costs: number; costsYear?: string }> {
    if (nature === 'scpi') return { costs: 0 };
    const { rentalYearService } = await import('../tax/rental/rentalYearService');
    const year = rentalYearService.latestOf(instrumentId);
    if (!year) return { costs: 0 };
    return { costs: RECURRING_COSTS.reduce((sum, field) => sum + (year.amounts[field] ?? 0), 0) / 12, costsYear: year.taxYear };
}

export const rentService = {
    /** True when the portfolio has something to follow. */
    hasAny: (): boolean => rentedInstruments(heldQuantities()).length > 0,

    /** Months of rent only: what the notifications need. */
    async months(today: string = localDay()): Promise<Array<{ instrumentId: string; name: string; currency: string; months: RentMonth[] }>> {
        const held = heldQuantities();
        const instruments = rentedInstruments(held);
        const tracked = await trackAll(instruments, held, today);
        return instruments.map(({ id, name, denominationCurrency }) => ({ instrumentId: id, name, currency: denominationCurrency, months: tracked.get(id)?.months ?? [] }));
    },

    async list(today: string = localDay()): Promise<RentedAsset[]> {
        await delay(150);
        const held = heldQuantities();
        const instruments = rentedInstruments(held);
        if (instruments.length === 0) return [];
        const [tracked, overviews] = await Promise.all([trackAll(instruments, held, today), liabilityService.list()]);
        return Promise.all(instruments.map(async instrument => {
            const details = realEstateDetailsOf(instrument);
            const currency = instrument.denominationCurrency;
            const { months, income, paidOut } = tracked.get(instrument.id) ?? { months: [], income: null, paidOut: true };
            const linked = overviews.filter(({ liability }) => liability.linkedInstrumentId === instrument.id);
            const convert = linked.some(({ liability }) => liability.currency !== currency) ? await liabilityService.getConverter(currency) : (amount: number) => amount;
            const loans = linked.map(({ liability, monthlyPayment, remainingShare }): PropertyLoan => ({
                id: liability.id,
                name: liability.name,
                monthlyPayment: Math.round(convert(monthlyPayment * liability.share, liability.currency) * 100) / 100,
                remaining: Math.round(convert(remainingShare, liability.currency) * 100) / 100,
            }));
            const { costs, costsYear } = await monthlyCosts(instrument.id, details?.nature);
            return {
                instrumentId: instrument.id,
                name: instrument.name,
                currency,
                nature: details?.nature ?? 'dwelling',
                ...(details?.use ? { use: details.use } : {}),
                ...(details?.letting ? { letting: details.letting } : {}),
                share: held.get(instrument.id) ?? 0,
                ...(details?.tenancy ? { tenancy: details.tenancy } : {}),
                ...(details?.scpi ? { scpi: details.scpi } : {}),
                months,
                income,
                paidOut,
                loans,
                ...(costsYear ? { costsYear } : {}),
                balance: propertyBalance({ rent: paidOut ? income?.monthly ?? 0 : 0, loanPayment: loans.reduce((sum, { monthlyPayment }) => sum + monthlyPayment, 0), costs }),
            };
        }));
    },

    /** What the user says about a month without its rent; null takes the answer back. */
    async decide(instrumentId: string, month: string, decision: RentDecision['decision'] | null): Promise<boolean> {
        await delay(50);
        if (!MONTH.test(month) || (decision !== null && !RENT_DECISIONS.includes(decision))) return false;
        if (!rentedInstruments(heldQuantities()).some(({ id }) => id === instrumentId)) return false;
        const others = readDecisions().filter(item => item.instrumentId !== instrumentId || item.month !== month);
        appStorage.setItem(RENT_DECISIONS_KEY, JSON.stringify({ version: 1, items: decision ? [...others, { instrumentId, month, decision }] : others }));
        return true;
    },

    /** The user says that nobody rents the property any more: its other facts stay as they are. */
    async markVacant(instrumentId: string): Promise<boolean> {
        const details = realEstateDetailsOf(db.getInstruments().find(({ id }) => id === instrumentId));
        if (!details || !isLet(details)) return false;
        await instrumentService.updateInstrument(instrumentId, { details: { ...details, use: 'vacant' } });
        return true;
    },
};

async function trackAll(instruments: readonly Instrument[], held: ReadonlyMap<string, number>, today: string): Promise<Map<string, Tracked>> {
    const result = new Map<string, Tracked>();
    for (const currency of new Set(instruments.map(({ denominationCurrency }) => denominationCurrency))) {
        const tracked = await track(instruments.filter(({ denominationCurrency }) => denominationCurrency === currency), held, currency, today);
        for (const [id, value] of tracked) result.set(id, value);
    }
    return result;
}
