/**
 * The Transactions page on a journal that holds on-chain operations (TGLA-359): each type has its own name,
 * an unknown price is not a price of zero, small quantities stay readable and a long history comes in pages.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../src/i18n';
import type { Transaction } from '../../../src/types';

const { getTransactions } = vi.hoisted(() => ({ getTransactions: vi.fn() }));
vi.mock('../../../src/services/transactionService', () => ({ transactionService: { getTransactions } }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ transactions: [] }) }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { language: 'en' } } }) }));

import Transactions from '../../../src/pages/Transactions';

const operation = (over: Partial<Transaction>): Transaction => ({
    id: 'tx-1', date: '2026-03-02', type: 'Buy', instrument: 'Ethereum', symbol: 'ETH', amount: 1, price: 2000, total: 2000,
    currency: 'EUR', source: 'Ledger', fees: 0, status: 'Completed', assetClass: 'Crypto', ...over,
});

const show = async (list: Transaction[]): Promise<HTMLElement[]> => {
    getTransactions.mockResolvedValue(list);
    render(<MemoryRouter><Transactions /></MemoryRouter>);
    await screen.findAllByRole('button', { name: 'Edit' });
    return rows();
};
/** The rows of the table, its heading left out */
const rows = (): HTMLElement[] => screen.getAllByRole('row').slice(1);
/** The text of each cell of a row */
const cells = (row: HTMLElement): string[] => within(row).getAllByRole('cell').map(cell => cell.textContent ?? '');

describe('Transactions page', () => {
    beforeEach(() => {
        getTransactions.mockReset();
        // jsdom has no layout: a change of page scrolls back to the top of the list
        Element.prototype.scrollIntoView = vi.fn();
    });

    it('names every type of operation', async () => {
        const list = await show([
            operation({ id: 'a', type: 'Income' }),
            operation({ id: 'b', type: 'Fee' }),
            operation({ id: 'c', type: 'Transfer' }),
            operation({ id: 'd', type: 'Adjustment' }),
        ]);

        expect(list.map(row => cells(row)[2])).toEqual(['Income', 'Fee', 'Transfer', 'Adjustment']);
    });

    it('filters on every type of operation', async () => {
        await show([operation({})]);

        fireEvent.change(screen.getByLabelText('Side'), { target: { value: 'Fee' } });

        await vi.waitFor(() => expect(getTransactions).toHaveBeenLastCalledWith(expect.objectContaining({ side: 'Fee' })));
    });

    it('shows a dash for the price and total nobody knows', async () => {
        const [unknown, free] = await show([
            operation({ id: 'a', type: 'Deposit', price: 0, total: 0, unpriced: true }),
            operation({ id: 'b', price: 0, total: 0 }),
        ]);

        expect(cells(unknown).slice(6, 8)).toEqual(['—', '—']);
        expect(cells(free).slice(6, 8)).toEqual(['€0.00', '€0.00']);
    });

    it('keeps the decimals of a small quantity', async () => {
        const [fee] = await show([operation({ type: 'Fee', amount: 0.00002134 })]);

        expect(cells(fee)[5]).toBe('0.00002134');
    });

    it('cuts a long history into pages', async () => {
        const first = await show(Array.from({ length: 120 }, (_, index) => operation({ id: `tx-${index}`, amount: index + 1 })));
        expect(first).toHaveLength(50);
        expect(screen.getByText('Operations 1–50 of 120')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));

        expect(rows()).toHaveLength(20);
        expect(cells(rows()[0])[5]).toBe('101');
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('goes back to the first page when a filter changes', async () => {
        await show(Array.from({ length: 120 }, (_, index) => operation({ id: `tx-${index}` })));
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));

        fireEvent.change(screen.getByLabelText('Side'), { target: { value: 'Buy' } });

        expect(await screen.findByText('Operations 1–50 of 120')).toBeTruthy();
    });

    it('never makes a row wait longer than the first ones', async () => {
        const list = await show(Array.from({ length: 40 }, (_, index) => operation({ id: `tx-${index}` })));

        expect(parseInt(list[39].style.animationDelay, 10)).toBeLessThanOrEqual(300);
    });
});
