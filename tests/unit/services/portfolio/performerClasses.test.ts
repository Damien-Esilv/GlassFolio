import { describe, it, expect } from 'vitest';
import {
    DEFAULT_PERFORMER_CLASSES,
    PERFORMER_SELECTABLE_CLASSES,
    filterPerformerPositions,
    resolvePerformerClasses,
} from '../../../../src/services/portfolio/performerClasses';
import type { Position } from '../../../../src/types';

const pos = (id: string, type: string): Position => ({
    id, instrument: id, symbol: id, quantity: 1, avgCost: 1, lastPrice: 1, marketValue: 1,
    unrealizedPL: 0, unrealizedPLPercent: 0, currency: 'EUR', type,
} as Position);

describe('best and worst performer classes (TGLA-297)', () => {
    const positions = [pos('aapl', 'Equity'), pos('cw8', 'ETF'), pos('car', 'Vehicle'), pos('flat', 'RealEstate'), pos('cash', 'Cash'), pos('coin', 'PreciousMetal')];

    it('leaves vehicles, property and cash out by default', () => {
        const kept = filterPerformerPositions(positions, DEFAULT_PERFORMER_CLASSES).map(p => p.id);
        expect(kept).toEqual(['aapl', 'cw8', 'coin']);
    });

    it('ranks only the classes the user picked, never cash', () => {
        expect(filterPerformerPositions(positions, ['Vehicles', 'Cash']).map(p => p.id)).toEqual(['car']);
    });

    it('falls back to the default when nothing is stored and drops unknown classes', () => {
        expect(resolvePerformerClasses(undefined)).toEqual(DEFAULT_PERFORMER_CLASSES);
        expect(resolvePerformerClasses(['ETFs', 'Nope', 'Cash'])).toEqual(['ETFs']);
        expect(resolvePerformerClasses([])).toEqual([]);
    });

    it('offers every class except cash', () => {
        expect(PERFORMER_SELECTABLE_CLASSES).not.toContain('Cash');
        expect(PERFORMER_SELECTABLE_CLASSES).toContain('Vehicles');
    });
});
