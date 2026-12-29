/**
 * UK share identification (TGLA-356): same day, then the following 30 days, then the Section 104 holding.
 * Every expected figure is worked out by hand in the comment above it.
 */
import { describe, expect, it } from 'vitest';
import { matchDisposals, type PoolMovement } from '../../../../../src/services/tax/jurisdictions/uk/shareMatching';

const buy = (id: string, date: string, quantity: number, cost: number): PoolMovement => ({ kind: 'acquisition', id, date, quantity, cost });
/** Bought or received at a cost nobody can prove */
const unsure = (id: string, date: string, quantity: number): PoolMovement => ({ kind: 'acquisition', id, date, quantity, cost: 0, doubtful: true });
const sell = (id: string, date: string, quantity: number, proceeds: number, fees = 0): PoolMovement => ({ kind: 'disposal', id, date, quantity, proceeds, fees });

/** Shares divided (more of them) or grouped (fewer): `quantity` is the difference */
const split = (id: string, date: string, quantity: number): PoolMovement => ({ kind: 'split', id, date, quantity });

describe('matchDisposals', () => {
    it('spreads the cost of the holding over the shares a split gave (TCGA 1992 s127)', () => {
        const result = matchDisposals([buy('pool', '2024-01-02', 10, 3000), split('x3', '2024-03-01', 20), sell('s', '2024-04-15', 15, 1800)], 30);
        // 10 shares for £3,000 became 30: 15 of them cost £1,500, and the split is neither a purchase nor a disposal
        expect(result.disposals).toEqual([expect.objectContaining({ quantity: 15, cost: 1500, shortfall: 0, matches: [{ rule: 'section104', quantity: 15, cost: 1500 }] })]);
        expect(result.pool).toEqual({ quantity: 15, cost: 1500 });
    });

    it('compares shares sold before a split with those bought back after it, in the same units', () => {
        const result = matchDisposals([
            buy('pool', '2024-01-02', 10, 1000),
            sell('s', '2024-03-01', 2, 240),
            split('x2', '2024-03-10', 8),
            buy('back', '2024-03-20', 4, 220),
        ], 30);
        // The 4 shares bought within 30 days are the 2 sold: £220, not £200 from the pool
        expect(result.disposals[0]).toMatchObject({ quantity: 2, cost: 220, matches: [{ rule: 'bedAndBreakfast', quantity: 2, cost: 220, acquiredOn: '2024-03-20' }] });
        expect(result.pool).toEqual({ quantity: 20, cost: 1000 });
    });

    it('counts what was sold on the day of a split in new shares, and shares grouped into fewer', () => {
        const result = matchDisposals([buy('pool', '2024-01-02', 100, 500), split('1-for-10', '2024-03-01', -90), sell('s', '2024-03-01', 4, 260)], 30);
        expect(result.disposals[0]).toMatchObject({ quantity: 4, cost: 200, shortfall: 0 });
        expect(result.pool).toEqual({ quantity: 6, cost: 300 });
    });

    it('takes the shares of a split nobody saw the holding of at no cost, and says it is not certain', () => {
        const [disposal] = matchDisposals([split('x2', '2024-03-01', 10), sell('s', '2024-04-15', 10, 100)], 30).disposals;
        expect(disposal).toMatchObject({ quantity: 10, cost: 0, shortfall: 0, doubtful: ['x2'] });
    });

    it('matches the same day, then the next 30 days, then the pool', () => {
        const result = matchDisposals([
            buy('a', '2024-05-01', 100, 1000),
            buy('b', '2024-06-01', 50, 750),
            sell('s', '2024-07-01T15:00:00Z', 60, 1200),
            buy('c', '2024-07-01T09:00:00Z', 10, 180),
            buy('d', '2024-07-20', 20, 300),
        ], 30);
        // Same day: 10 from c (£180). Next 30 days: 20 from d (£300). Pool of a + b: 150 for £1,750, so 30 cost £350.
        const [disposal] = result.disposals;
        expect(disposal.matches.map(m => [m.rule, m.quantity, Math.round(m.cost * 100) / 100])).toEqual([
            ['sameDay', 10, 180],
            ['bedAndBreakfast', 20, 300],
            ['section104', 30, 350],
        ]);
        expect(disposal.cost).toBeCloseTo(830, 6);
        expect(disposal.proceeds - disposal.cost).toBeCloseTo(370, 6);
        // Pool left: 120 for £1,400; d was used up by the 30-day rule and never joins the pool
        expect(result.pool.quantity).toBeCloseTo(120, 9);
        expect(result.pool.cost).toBeCloseTo(1400, 6);
    });

    it('counts 30 days after the disposal, not 31', () => {
        const movements = [buy('pool', '2024-01-01', 10, 100), sell('s', '2024-03-01', 2, 40), buy('in', '2024-03-31', 1, 30), buy('out', '2024-04-01', 1, 50)];
        const [disposal] = matchDisposals(movements, 30).disposals;
        // 31 March is the 30th day: matched at £30. 1 April is not: the second unit comes from the pool at £10.
        expect(disposal.matches.map(m => [m.rule, m.quantity, m.cost])).toEqual([['bedAndBreakfast', 1, 30], ['section104', 1, 10]]);
    });

    it('lets an earlier disposal take the 30-day acquisitions first', () => {
        const result = matchDisposals([
            buy('pool', '2023-12-01', 20, 100),
            sell('first', '2024-01-10', 10, 200),
            sell('second', '2024-01-20', 10, 200),
            buy('later', '2024-01-25', 15, 150),
        ], 30);
        // first: 10 of the 15 bought on 25 January (£100). second: the 5 left (£50), then 5 of the pool of 20 for £100 (£25).
        expect(result.disposals[0].cost).toBeCloseTo(100, 9);
        expect(result.disposals[1].cost).toBeCloseTo(75, 9);
        expect(result.pool).toEqual({ quantity: 15, cost: 75 });
    });

    it('treats every disposal of a day as one, at the average of that day', () => {
        const result = matchDisposals([
            buy('pool', '2024-01-01', 10, 100),
            sell('s1', '2024-02-01T10:00:00Z', 2, 30),
            sell('s2', '2024-02-01T16:00:00Z', 3, 45, 5),
        ], 30);
        expect(result.disposals).toHaveLength(1);
        expect(result.disposals[0]).toMatchObject({ movementIds: ['s1', 's2'], quantity: 5, proceeds: 75, fees: 5, cost: 50 });
    });

    it('matches a sale beyond the holdings at zero cost and says so', () => {
        const [disposal] = matchDisposals([buy('pool', '2024-01-01', 2, 20), sell('s', '2024-02-01', 5, 100)], 30).disposals;
        expect(disposal.shortfall).toBe(3);
        expect(disposal.cost).toBe(20);
        expect(disposal.matches.at(-1)).toEqual({ rule: 'unmatched', quantity: 3, cost: 0 });
    });

    it('takes a removal out of the pool at its average cost, without a disposal', () => {
        const result = matchDisposals([
            buy('pool', '2024-01-01', 10, 100),
            { kind: 'removal', id: 'r', date: '2024-01-05', quantity: 4 },
            sell('s', '2024-02-01', 6, 90),
        ], 30);
        expect(result.disposals).toHaveLength(1);
        // 6 left for £60 after the removal
        expect(result.disposals[0].cost).toBeCloseTo(60, 9);
        expect(result.pool).toEqual({ quantity: 0, cost: 0 });
    });

    it('names the doubtful acquisitions of the pool a cost comes from, until the pool is empty', () => {
        const { disposals } = matchDisposals([
            buy('known', '2024-01-01', 1, 100), unsure('gift', '2024-01-05', 1), sell('half', '2024-02-01', 1, 500), sell('rest', '2024-03-01', 1, 500),
            buy('fresh', '2024-04-10', 1, 300), sell('later', '2024-05-20', 1, 500),
        ], 30);
        expect(disposals.map(disposal => disposal.doubtful)).toEqual([['gift'], ['gift'], []]);
        expect(disposals[2].cost).toBe(300);
    });

    it('names a doubtful acquisition only for the disposal matched with it', () => {
        const { disposals } = matchDisposals([
            unsure('pool', '2024-01-01', 5), buy('same', '2024-02-01', 1, 100), sell('first', '2024-02-01', 1, 500), sell('second', '2024-03-01', 1, 500), unsure('next', '2024-03-10', 1),
        ], 30);
        // The first is matched with the purchase of its day, the second with what arrived nine days later
        expect(disposals.map(disposal => disposal.doubtful)).toEqual([[], ['next']]);
    });

    it('carries the doubt of a movement nobody can measure, from its day on', () => {
        const { disposals } = matchDisposals([
            buy('pool', '2024-01-01', 10, 100), sell('before', '2024-02-01', 1, 50), { kind: 'removal', id: 'unread', date: '2024-03-01', quantity: 0, doubtful: true }, sell('after', '2024-04-01', 1, 50),
        ], 30);
        expect(disposals.map(disposal => [disposal.cost, disposal.doubtful])).toEqual([[10, []], [10, ['unread']]]);
    });

    it('does not take a rounding error on hundreds of millions of coins for a shortfall, nor for coins left', () => {
        const [bought, more, sold] = [100_000_000.1, 200_000_000.2, 300_000_000.3];
        expect(bought + more).not.toBe(sold);
        const whole = matchDisposals([unsure('a', '2024-01-01', bought), buy('b', '2024-01-02', more, 20), sell('s', '2024-02-01', sold, 40), buy('c', '2024-06-01', 1, 5), sell('t', '2024-08-01', 1, 9)], 30);
        expect(whole.disposals.map(disposal => [disposal.shortfall, disposal.doubtful])).toEqual([[0, ['a']], [0, []]]);
        const slightlyMore = matchDisposals([unsure('a', '2024-01-01', sold + 6e-8), sell('s', '2024-02-01', sold, 40), buy('c', '2024-06-01', 1, 5), sell('t', '2024-08-01', 1, 9)], 30);
        expect(slightlyMore.disposals[1].doubtful).toEqual([]);
    });
});
