/** The curve of the dashboard (TGLA-449): what was held at each moment, times what it was worth then. */
import { describe, expect, it } from 'vitest';
import { legacyHoldingSteps, type HoldingStep } from '../../../../src/services/portfolio/holdingSteps';
import { curvePeriod, valueCurve, type CurveContext } from '../../../../src/services/portfolio/valueCurve';
import type { Position, Transaction } from '../../../../src/types';

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 1);
const day = (n: number): number => START + n * DAY;
const NOW = day(10);
const position = (symbol: string, avgCost: number, lastPrice: number, currency = 'EUR'): Position => ({ id: symbol, symbol, avgCost, lastPrice, currency } as Position);
const curve = (steps: HoldingStep[], times: number[], context: Partial<CurveContext> = {}): { value: number; invested: number }[] =>
    valueCurve(steps, times, { now: NOW, positions: [], histories: new Map(), dated: new Map(), toBase: amount => amount, ...context });
/** The estimate moves by 1.2 % at most around the line between the cost and today's price */
const about = (value: number, expected: number): void => { expect(Math.abs(value - expected)).toBeLessThanOrEqual(expected * 0.012); };

describe('valueCurve', () => {
    it('counts an asset from the moment it is bought, at a price that goes from its cost to today\'s', () => {
        const [before, atPurchase, halfway, today] = curve([{ time: day(2), symbol: 'CW8', quantity: 3, cost: 300 }], [day(1), day(2), day(6), NOW], { positions: [position('CW8', 100, 180)] });
        expect(before).toEqual({ value: 0, invested: 0 });
        about(atPurchase.value, 300);
        about(halfway.value, 420);
        about(today.value, 540);
        expect(today.invested).toBe(300);
    });

    it('reads the real closing price of the day when it knows it', () => {
        const closes = [{ timestamp: day(3), price: 110 }, { timestamp: day(5), price: 90 }, { timestamp: day(8), price: 150 }];
        const points = curve([{ time: day(0), symbol: 'CW8', quantity: 2 }], [day(1), day(4), day(5), day(9)], { positions: [position('CW8', 100, 180)], histories: new Map([['CW8', closes]]) });
        expect(points.map(({ value }) => value)).toEqual([220, 220, 180, 300]);
    });

    it('goes straight from one dated value to the next, without noise', () => {
        const dated = new Map([['HOUSE', [{ time: day(4), value: 200 }, { time: day(8), value: 240 }]], ['NEW', []]]);
        const steps = [{ time: day(0), symbol: 'HOUSE', quantity: 1 }, { time: day(0), symbol: 'NEW', quantity: 1 }];
        const positions = [position('HOUSE', 100, 240), position('NEW', 0, 0)];
        expect(curve(steps, [day(0), day(2), day(4), day(6), day(9)], { positions, dated }).map(({ value }) => value)).toEqual([100, 150, 200, 220, 240]);
    });

    it('values an asset sold since with its own operations', () => {
        const steps = [{ time: day(1), symbol: 'OLD', quantity: 4, cost: 80, price: 20 }, { time: day(6), symbol: 'OLD', quantity: -4, cost: -80, price: 30 }];
        const [held, sold] = curve(steps, [day(3), day(7)]);
        about(held.value, 80);
        expect(held.invested).toBe(80);
        expect(sold).toEqual({ value: 0, invested: 0 });
    });

    it('takes an overdraft off the total, in its currency', () => {
        const steps = [{ time: day(1), symbol: 'USD', quantity: 100, cost: 100, currency: 'USD' }, { time: day(2), symbol: 'USD', quantity: -350, cost: -100, currency: 'USD' }];
        const [, overdrawn] = curve(steps, [day(1), day(3)], { positions: [position('USD', 1, 1, 'USD')], toBase: (amount, currency) => (currency === 'USD' ? amount * 0.8 : amount) });
        expect(overdrawn).toEqual({ value: -200, invested: -200 });
    });
});

describe('curvePeriod', () => {
    const now = new Date(2026, 6, 15, 12);

    it.each([['1D', 24, 'hour'], ['1W', 7, 'day'], ['1M', 30, 'day'], ['3M', 13, 'day'], ['YTD', 8, 'month'], ['1Y', 12, 'month'], ['ALL', 24, 'month']])('shows %s with %i points, up to now', (range, points, label) => {
        const period = curvePeriod(range, now, new Date(2020, 0, 5).getTime());
        expect(period.times).toHaveLength(points);
        expect(period.label).toBe(label);
        expect(period.times.at(-1)).toBeCloseTo(now.getTime(), -1);
    });

    it('starts the whole history at the first operation', () => {
        expect(curvePeriod('ALL', now, new Date(2020, 0, 5).getTime()).times[0]).toBe(new Date(2020, 0, 5).getTime());
        expect(curvePeriod('ALL', now).times[0]).toBe(new Date(2024, 6, 15, 12).getTime());
        expect(curvePeriod('YTD', now).times[0]).toBe(new Date(2026, 0, 1).getTime());
    });
});

describe('legacyHoldingSteps', () => {
    it('reads the operations of an old backup in order, and never sells more than what is held', () => {
        const operation = (type: Transaction['type'], date: string, amount: number, price = 0): Transaction => ({ id: date, type, date, symbol: 'AAPL', amount, price, currency: 'USD' } as Transaction);
        expect(legacyHoldingSteps([operation('Sell', '2025-03-01', 9, 12), operation('Buy', '2025-01-01', 5, 10), operation('Income', '2025-02-01', 3)])
            .map(({ quantity, price }) => [quantity, price])).toEqual([[5, 10], [0, undefined], [-5, 12]]);
    });
});
