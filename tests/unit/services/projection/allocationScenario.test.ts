import { describe, it, expect } from 'vitest';
import { allocationSlices, blendedReturn, classReturn, withAllocation } from '../../../../src/services/projection/allocationScenario';
import { CLASS_RETURN_ASSUMPTIONS, MY_ALLOCATION_ID, getProjectionScenario } from '../../../../src/config/projectionScenarios';
import { projectWealth, resolveScenario } from '../../../../src/services/projection/projectionEngine';
import { parseAllocationSettings } from '../../../../src/services/projection/projectionService';

describe('own allocation scenario (TGLA-333)', () => {
    it('weights the return of each class held by its value', () => {
        const slices = allocationSlices({ ETFs: 75_000, Cash: 25_000, Crypto: 0 });
        expect(slices.map(slice => slice.classId)).toEqual(['ETFs', 'Cash']);
        expect(slices[0].weightPct).toBe(75);
        expect(blendedReturn(slices)).toBeCloseTo(0.75 * CLASS_RETURN_ASSUMPTIONS.ETFs + 0.25 * CLASS_RETURN_ASSUMPTIONS.Cash, 2);
    });

    it('uses the user return first, then the class default, then the one for other assets', () => {
        expect(classReturn('ETFs', { ETFs: 9 })).toBe(9);
        expect(classReturn('Vehicles')).toBe(-10);
        expect(classReturn('Unknown')).toBe(CLASS_RETURN_ASSUMPTIONS.Other);
    });

    it('falls back to the scenario default when nothing is held', () => {
        expect(blendedReturn(allocationSlices({}))).toBe(getProjectionScenario(MY_ALLOCATION_ID)?.grossReturnPct);
    });

    it('fills in My portfolio only, then applies the fee change', () => {
        const base = getProjectionScenario(MY_ALLOCATION_ID)!;
        const allocation = { returns: {}, wrapper: 'pea' as const, blendedReturnPct: 4.2 };
        expect(withAllocation(getProjectionScenario('livret_a')!, allocation).grossReturnPct).toBe(1.7);
        const resolved = resolveScenario(base, { allocation, overrides: { [MY_ALLOCATION_ID]: { annualFeesPct: 1 } } });
        expect(resolved).toMatchObject({ grossReturnPct: 4.2, wrapper: 'pea', annualFeesPct: 1 });
    });

    it('drops unknown classes and wrappers when read back', () => {
        expect(parseAllocationSettings({ returns: { ETFs: 7, Nope: 3 }, wrapper: 'moon', blendedReturnPct: 99 }))
            .toEqual({ returns: { ETFs: 7 }, wrapper: 'cto', blendedReturnPct: 50 });
    });

    it('gives the year the PEA ceiling is passed', () => {
        const result = projectWealth({ initial: 25_000, monthlyContribution: 2_000, years: 20, grossReturnPct: 6, annualFeesPct: 0.2, wrapper: 'pea', taxYear: '2026' });
        expect(result.depositCapYear).toBe(6);
        expect(result.depositCap).toBe(150_000);
        expect(projectWealth({ initial: 0, monthlyContribution: 100, years: 10, grossReturnPct: 6, annualFeesPct: 0, wrapper: 'pea' }).depositCapYear).toBeNull();
    });
});

describe('filterPositions and paymentBreakdown (TGLA-335, TGLA-332)', () => {
    it('filters held positions by several classes at once, without any fetch', async () => {
        const { filterPositions } = await import('../../../../src/services/portfolioService');
        const base = { quantity: 1, avgCost: 1, lastPrice: 1, marketValue: 1, unrealizedPL: 0, unrealizedPLPercent: 0, currency: 'EUR' };
        const positions = [
            { ...base, id: '1', instrument: 'Apple', symbol: 'AAPL', type: 'Stock' },
            { ...base, id: '2', instrument: 'World', symbol: 'CW8', type: 'ETF' },
            { ...base, id: '3', instrument: 'Bitcoin', symbol: 'BTC', type: 'Crypto' },
        ] as Parameters<typeof filterPositions>[0];
        expect(filterPositions(positions, { types: ['ETFs', 'Crypto'] }).map(p => p.id)).toEqual(['2', '3']);
        expect(filterPositions(positions, { types: [] }).length).toBe(3);
        expect(filterPositions(positions, { searchQuery: 'btc' }).map(p => p.id)).toEqual(['3']);
    });

    it('splits the monthly payment into capital, interest and insurance per year', async () => {
        const { paymentBreakdown } = await import('../../../../src/services/liabilities/liabilityService');
        const loan = {
            id: 'l1', name: 'Home', kind: 'mortgage', principal: 120_000, annualRate: 3, durationMonths: 240, startDate: '2026-01-05',
            currency: 'EUR', share: 1, insurance: { mode: 'initial', annualRate: 0.3 }, events: [], createdAt: '', updatedAt: '',
        } as unknown as Parameters<typeof paymentBreakdown>[0][number];
        const years = paymentBreakdown([loan]);
        expect(years[0].year).toBe(2026);
        expect(years[0].insurance).toBeCloseTo(30, 0);
        expect(years[0].interest).toBeGreaterThan(years[years.length - 1].interest);
        expect(years[years.length - 1].principal).toBeGreaterThan(years[0].principal);
    });
});
