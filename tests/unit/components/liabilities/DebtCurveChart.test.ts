import { describe, it, expect } from 'vitest';
import { splitAtToday } from '../../../../src/components/liabilities/DebtCurveChart';

describe('debt curve split at today (TGLA-300)', () => {
    const data = [
        { date: '2025-01-01', debt: 100 },
        { date: '2025-02-01', debt: 90 },
        { date: '2025-03-01', debt: 80 },
        { date: '2025-04-01', debt: 70 },
    ];

    it('draws the months behind as repaid and the rest as to come, joined at the last past month', () => {
        const points = splitAtToday(data, '2025-02-15');
        expect(points.map(p => p.paid)).toEqual([100, 90, null, null]);
        expect(points.map(p => p.projected)).toEqual([null, 90, 80, 70]);
    });

    it('shows everything as to come before the loan starts', () => {
        const points = splitAtToday(data, '2024-12-31');
        expect(points.every(p => p.paid === null)).toBe(true);
        expect(points.map(p => p.projected)).toEqual([100, 90, 80, 70]);
    });
});
