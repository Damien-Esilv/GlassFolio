/**
 * Rate watch (Epic E09 — TGLA-037): the market rate for house purchase loans in France, read from the ECB data portal
 * (keyless, public, monthly MIR series), and the renegotiation rule applied to a loan.
 */
import type { Liability, MarketRate } from '../../types/liabilities';
import { buildSchedule } from './amortization';
import { capitalDue, simulateEarlyRepayment } from './liabilityService';

/** Bank interest rates on loans to households for house purchase, new business, France (monthly) */
export const ECB_MORTGAGE_RATE_URL = 'https://data-api.ecb.europa.eu/service/data/MIR/M.FR.B.A2C.A.R.A.2250.EUR.N?lastNObservations=1&format=csvdata';

/** Usual thresholds: a gap of 0.7 point or more, 70 000 or more still due, less than half the loan elapsed */
export const RENEGOTIATION_MIN_GAP = 0.7;
export const RENEGOTIATION_MIN_REMAINING = 70_000;
/** Bank fees and guarantee of a new loan, estimated as a share of the capital due */
const NEW_LOAN_COST_SHARE = 0.01;

/** Last figure of the ECB CSV answer, or null when the answer is not the expected series. */
export function parseEcbCsv(csv: string): MarketRate | null {
    const lines = csv.trim().split(/\r?\n/);
    if (lines.length < 2) return null;
    const header = lines[0].split(',');
    const periodAt = header.indexOf('TIME_PERIOD');
    const valueAt = header.indexOf('OBS_VALUE');
    if (periodAt < 0 || valueAt < 0) return null;
    const cells = lines[lines.length - 1].split(',');
    const value = Number(cells[valueAt]);
    const period = cells[periodAt];
    if (!Number.isFinite(value) || value < 0 || value > 30 || !/^\d{4}-\d{2}$/.test(period ?? '')) return null;
    return { value, period, source: 'ecb' };
}

export async function fetchEcbMortgageRate(fetcher: typeof fetch = fetch): Promise<MarketRate | null> {
    try {
        const response = await fetcher(ECB_MORTGAGE_RATE_URL, { headers: { Accept: 'text/csv' } });
        if (!response.ok) return null;
        return parseEcbCsv(await response.text());
    } catch {
        return null;
    }
}

export interface RenegotiationAdvice {
    gap: number;
    remaining: number;
    elapsedShare: number;
    interestSaved: number;
    penalty: number;
    estimatedCosts: number;
    netGain: number;
    worthwhile: boolean;
}

/** What moving the rest of the loan to the market rate from `on` would save, net of penalty and new loan costs. */
export function renegotiationAdvice(loan: Liability, market: MarketRate, on: string): RenegotiationAdvice {
    const schedule = buildSchedule(loan);
    const current = schedule.rows.find(row => row.date > on)?.rate ?? loan.annualRate;
    const remaining = capitalDue(loan, on, schedule);
    const elapsed = schedule.rows.filter(row => row.date <= on).length;
    const elapsedShare = schedule.rows.length ? elapsed / schedule.rows.length : 1;
    const after = buildSchedule({ ...loan, events: [...loan.events, { id: 'watch', date: on, type: 'rate', annualRate: market.value }] });
    const round = (value: number): number => Math.round(value * 100) / 100;
    const interestSaved = round(schedule.totalInterest - after.totalInterest);
    // Moving the loan elsewhere repays it in full: the penalty follows the loan kind (none for a PTZ or a family loan)
    const penalty = simulateEarlyRepayment(loan, remaining, on, 'full').penalty;
    const estimatedCosts = round(remaining * NEW_LOAN_COST_SHARE);
    const gap = round(current - market.value);
    const netGain = round(interestSaved - penalty - estimatedCosts);
    return {
        gap, remaining, elapsedShare: round(elapsedShare), interestSaved, penalty, estimatedCosts, netGain,
        worthwhile: gap >= RENEGOTIATION_MIN_GAP && remaining >= RENEGOTIATION_MIN_REMAINING && elapsedShare < 0.5 && netGain > 0,
    };
}
