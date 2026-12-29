/** Which transfers the app asks about: large, unusual, unexplained (Epic E59 — TGLA-390). */
import { describe, expect, it } from 'vitest';
import { unusualInflows, type Inflow } from '../../../../../src/services/tax/windfall/windfall';

const inflow = (id: string, amount: number, over: Partial<Inflow> = {}): Inflow => ({ id, date: '2025-05-12', amount, label: id, merchantKey: id, categoryId: 'other_income', ...over });
const ids = (items: Inflow[], known: string[] = []): string[] => unusualInflows(items, new Set(known)).map(({ id }) => id);

describe('unusualInflows', () => {
    const everyday = [inflow('a', 40), inflow('b', 60), inflow('c', 80), inflow('d', 120)];

    it('asks about a large transfer that stands out, largest first', () => {
        expect(ids([...everyday, inflow('gran', 3_000), inflow('car', 8_000)])).toEqual(['car', 'gran']);
    });

    it('leaves small ones, salaries and investment income alone', () => {
        expect(ids([...everyday, inflow('small', 900), inflow('pay', 2_500, { categoryId: 'salary' }), inflow('dividend', 5_000, { categoryId: 'investment_income' })])).toEqual([]);
    });

    it('leaves what comes back several times in the year alone', () => {
        const rent = ['r1', 'r2', 'r3'].map(id => inflow(id, 1_200, { merchantKey: 'tenant' }));
        expect(ids([...everyday, ...rent])).toEqual([]);
        expect(ids([inflow('x', 5_000), inflow('y', 5_200), inflow('z', 5_100), inflow('w', 4_900)])).toEqual([]);
    });

    it('never asks twice, nor about more than three at once', () => {
        const large = ['l1', 'l2', 'l3', 'l4', 'l5'].map((id, index) => inflow(id, 10_000 + index));
        const small = Array.from({ length: 9 }, (_, index) => inflow(`s${index}`, 50));
        expect(ids([...small, ...large], ['l5'])).toEqual(['l4', 'l3', 'l2']);
    });
});
