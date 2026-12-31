/**
 * The curve of the dashboard: what was held at each moment (`holdingSteps.ts`), times what it was worth then.
 */
import type { Position } from '../../types';
import type { HistoricalPricePoint } from '../priceService';
import type { HoldingStep } from './holdingSteps';
import { valueOnCurve, type ValuationAnchor } from './valuationHistory';

export interface CurvePeriod {
    /** Moments shown, oldest first */
    times: readonly number[];
    label: 'hour' | 'day' | 'month';
}

const before = (date: Date, { days = 0, years = 0 }: { days?: number; years?: number }): Date => {
    const earlier = new Date(date);
    earlier.setFullYear(date.getFullYear() - years, date.getMonth(), date.getDate() - days);
    return earlier;
};

/** Moments a range shows, up to `now`. `since`: the first operation, where the whole history starts. */
export function curvePeriod(timeRange: string, now: Date, since?: number): CurvePeriod {
    const ending = (start: Date, points: number, label: CurvePeriod['label']): CurvePeriod => {
        const step = Math.max(1000, (now.getTime() - start.getTime()) / (points - 1));
        return { times: Array.from({ length: points }, (_, i) => start.getTime() + i * step), label };
    };
    switch (timeRange) {
        case '1D': return ending(before(now, { days: 1 }), 24, 'hour');
        case '1W': return ending(before(now, { days: 7 }), 7, 'day');
        case '1M': return ending(before(now, { days: 30 }), 30, 'day');
        case '3M': return ending(before(now, { days: 90 }), 13, 'day');
        case 'YTD': return ending(new Date(now.getFullYear(), 0, 1), now.getMonth() + 2, 'month');
        case 'ALL': return ending(since === undefined ? before(now, { years: 2 }) : new Date(since), 24, 'month');
        default: return ending(before(now, { years: 1 }), 12, 'month');
    }
}

/** What one asset is, at a moment of the curve. */
interface Holding {
    quantity: number;
    cost?: number;
    /** Price of its last operation: an asset sold since has no position left to value it, and it is never worth 1 per unit */
    price?: number;
    currency?: string;
    /**
     * When it was (last) acquired: the estimated price moves from its cost to today's price over the time it is held,
     * not over the range on screen
     */
    since?: number;
}

export interface CurveContext {
    now: number;
    positions: readonly Position[];
    /** Real closing prices by symbol, oldest first */
    histories: ReadonlyMap<string, readonly HistoricalPricePoint[]>;
    /** Dated values of the assets not priced by the market, by symbol; an empty list when they have none */
    dated: ReadonlyMap<string, readonly ValuationAnchor[]>;
    toBase: (amount: number, currency: string) => number;
}

/** The last closing price known at a moment (the first one before it starts). */
function closeAt(points: readonly HistoricalPricePoint[], time: number): number {
    let lo = 0;
    let hi = points.length - 1;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (points[mid].timestamp <= time) lo = mid;
        else hi = mid - 1;
    }
    return points[lo].price;
}

/** What was held and what it had cost at each moment, in the base currency. */
export function valueCurve(steps: readonly HoldingStep[], times: readonly number[], { now, positions, histories, dated, toBase }: CurveContext): { value: number; invested: number }[] {
    const positionOf = new Map(positions.map(position => [position.symbol, position]));
    const holdings = new Map<string, Holding>();
    let next = 0;

    const follow = ({ symbol, time, quantity, cost, price, currency }: HoldingStep): void => {
        const held = holdings.get(symbol) ?? { quantity: 0 };
        const left = held.quantity + quantity;
        holdings.set(symbol, {
            quantity: left,
            cost: cost === undefined ? held.cost : (held.cost ?? 0) + cost,
            price: price ?? held.price,
            currency: currency ?? held.currency,
            since: held.quantity <= 0 && left > 0 ? time : held.since,
        });
    };

    /** Value of one unit: a dated value, a real close, or an estimate between its cost and today's price. */
    const unitValueAt = (symbol: string, index: number, since: number, cost: number, price: number): number => {
        const time = times[index];
        const progress = Math.min(1, Math.max(0, (time - since) / Math.max(1, now - since)));
        const estimate = cost + (price - cost) * progress;
        const values = dated.get(symbol);
        if (values) {
            // From its cost at purchase to its first dated value, then along its values, never with noise
            const first = values[0];
            if (!first) return estimate;
            if (time >= first.time || since >= first.time || cost <= 0) return valueOnCurve(values, time) ?? price;
            return cost + (first.value - cost) * Math.min(1, Math.max(0, (time - since) / (first.time - since)));
        }
        const closes = histories.get(symbol);
        return closes ? closeAt(closes, time) : estimate * (1 + Math.sin(index * 1.3 + symbol.length) * 0.012);
    };

    return times.map((time, index) => {
        while (next < steps.length && steps[next].time <= time) follow(steps[next++]);
        let value = 0;
        let invested = 0;
        for (const [symbol, held] of holdings) {
            const { quantity } = held;
            if (quantity === 0) continue;
            const position = positionOf.get(symbol);
            const currency = position?.currency || held.currency || 'EUR';
            if (quantity < 0) {
                // Only money goes below zero (an overdraft): it is worth its amount
                const missing = toBase(quantity, currency);
                value += missing;
                invested += missing;
                continue;
            }
            const cost = position ? position.avgCost : (held.cost !== undefined ? held.cost / quantity : held.price ?? 0);
            const price = position ? position.lastPrice : held.price ?? cost;
            value += toBase(quantity * unitValueAt(symbol, index, held.since ?? times[0], cost, price), currency);
            invested += toBase(quantity * cost, currency);
        }
        return { value, invested };
    });
}
