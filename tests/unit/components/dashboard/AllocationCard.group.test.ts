import { describe, it, expect } from 'vitest';
import { groupAllocation, type AllocationItem } from '../../../../src/components/dashboard/AllocationCard';

const item = (type: string, value: number): AllocationItem => ({ type, name: type, value, percentage: value, color: 'var(--color-accent-blue)' });

describe('allocation list grouping (TGLA-301)', () => {
    it('lists every class when there are five or fewer', () => {
        const items = [60, 15, 10, 8, 7].map((v, i) => item(`c${i}`, v));
        expect(groupAllocation(items)).toEqual({ shown: items, others: [] });
    });

    it('keeps the four largest and folds the rest into one group, five lines at most', () => {
        const items = [50, 20, 10, 8, 5, 4].map((v, i) => item(`c${i}`, v));
        const { shown, others } = groupAllocation(items);
        expect(shown.map(i => i.type)).toEqual(['c0', 'c1', 'c2', 'c3']);
        expect(others.map(i => i.type)).toEqual(['c4', 'c5']);
    });
});
