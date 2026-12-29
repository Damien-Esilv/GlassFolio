/** Money received once: what the page asks, and what it says about it (Epic E59 — TGLA-390). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
const operations = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../../../src/services/cashflow/cashflowService', () => ({ cashflowService: { listOperations: operations.list } }));

import { WindfallPanel } from '../../../../../src/components/tax/prepare/WindfallPanel';
import { WINDFALLS_STORAGE_KEY, windfallService } from '../../../../../src/services/tax/windfall/windfallService';
import { appStorage } from '../../../../../src/services/storage/appStorage';

const label = (name: string): HTMLElement => screen.getByLabelText(`tax:windfall.${name}`);
const type = (name: string, value: string): boolean => fireEvent.change(label(name), { target: { value } });
const show = (onChange = vi.fn()): ReturnType<typeof vi.fn> => {
    render(<WindfallPanel jurisdiction="FR" taxYear="2025" onChange={onChange} />);
    return onChange;
};

describe('WindfallPanel', () => {
    beforeEach(() => {
        appStorage.removeItem(WINDFALLS_STORAGE_KEY);
        operations.list.mockReset().mockResolvedValue([]);
    });

    it('asks what the kind needs, then says what to do', async () => {
        const onChange = show();
        fireEvent.click(await screen.findByText('tax:windfall.add'));
        expect(screen.queryByLabelText('tax:windfall.questions.professional')).toBeNull();
        type('kind', 'gambling');
        expect(label('questions.professional')).toBeInTheDocument();
        type('kind', 'cash_gift');
        type('amount', '5 000');
        type('date', '2025-05-12');
        type('questions.from', 'Anne');
        type('questions.tie', 'parent');
        expect(label('questions.giverAged')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:windfall.save'));

        const line = (await screen.findByText('tax:windfall.verdicts.giftNoDuty')).closest('li') as HTMLElement;
        expect(line).toHaveTextContent('tax:windfall.kinds.cash_gift');
        expect(line).toHaveTextContent('tax:windfall.declare.familyGift');
        expect(within(line).getByRole('link')).toHaveAttribute('href', expect.stringContaining('F10203'));
        expect(onChange).toHaveBeenCalled();
        expect(windfallService.ofYear('FR', '2025')[0].windfall).toMatchObject({ kind: 'cash_gift', amount: 5_000, from: 'Anne', tie: 'parent' });
    });

    it('says what is missing instead of saving', async () => {
        show();
        fireEvent.click(await screen.findByText('tax:windfall.add'));
        type('amount', '5000');
        type('date', '2025-05-12');
        fireEvent.click(screen.getByText('tax:windfall.save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('tax:windfall.errors.missing_tie');
        type('amount', 'abc');
        fireEvent.click(screen.getByText('tax:windfall.save'));
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('tax:windfall.errors.invalid_amount'));
        expect(windfallService.ofYear('FR', '2025')).toEqual([]);
    });

    it('asks where a large transfer comes from, and takes « nothing of the kind » for an answer', async () => {
        operations.list.mockResolvedValue(['gran', 'car'].map((id, index) => ({ id, amount: 9_000 + index, date: '2025-05-12T00:00:00.000Z', label: `VIR ${id}`, merchantKey: id, categoryId: 'other_income', categoryKind: 'income', excluded: false })));
        show();
        const question = (await screen.findByText(/VIR car/)).closest('li') as HTMLElement;
        fireEvent.click(within(question).getByText('tax:windfall.nothing'));
        await waitFor(() => expect(screen.queryByText(/VIR car/)).toBeNull());

        fireEvent.click(screen.getByText('tax:windfall.answer'));
        expect(label('amount')).toHaveValue('9000');
        expect(label('date')).toHaveValue('2025-05-12');
        type('kind', 'gambling');
        fireEvent.click(screen.getByText('tax:windfall.save'));
        expect(await screen.findByText('tax:windfall.verdicts.gambling')).toBeInTheDocument();
        expect(screen.queryByText(/VIR gran/)).toBeNull();
    });

    it('sets apart what is not on the return shown, and adds to the one it is on', async () => {
        await windfallService.save({ jurisdiction: 'FR', kind: 'gambling', date: '2025-05-12', amount: 5_000 });
        await windfallService.save({ jurisdiction: 'FR', kind: 'gambling', date: '2025-06-12', amount: 7_000, memberId: 'partner' });
        render(<WindfallPanel jurisdiction="FR" taxYear="2025" onChange={vi.fn()} covers={['partner']} />);
        expect(await screen.findAllByText('tax:windfall.verdicts.gambling')).toHaveLength(1);
        expect(screen.getAllByText(/tax:windfall\.notOnReturn/)).toHaveLength(1);
        fireEvent.click(screen.getByText('tax:windfall.add'));
        type('kind', 'gambling');
        type('amount', '900');
        type('date', '2025-07-12');
        fireEvent.click(screen.getByText('tax:windfall.save'));
        await waitFor(() => expect(windfallService.ofYear('FR', '2025', ['partner'])).toHaveLength(2));
    });

    it('follows the dates of the return shown, the year of a death', async () => {
        for (const date of ['2025-05-12', '2025-11-12']) await windfallService.save({ jurisdiction: 'FR', kind: 'gambling', date, amount: 5_000 });
        render(<WindfallPanel jurisdiction="FR" taxYear="2025" onChange={vi.fn()} covers={['self']} period={{ start: '2025-09-03', end: '2025-12-31', whole: [] }} />);
        expect(await screen.findAllByText('tax:windfall.verdicts.gambling')).toHaveLength(1);
        expect(screen.getAllByText(/tax:windfall\.notOnReturn/)).toHaveLength(1);
    });

    it('keeps what was declared, and shows the gifts of earlier years', async () => {
        await windfallService.save({ jurisdiction: 'FR', kind: 'cash_gift', date: '2025-05-12', amount: 5_000, tie: 'parent' });
        await windfallService.save({ jurisdiction: 'FR', kind: 'cash_gift', date: '2015-05-12', amount: 7_000, tie: 'parent' });
        const onChange = show();
        fireEvent.click(await screen.findByLabelText('tax:windfall.questions.declared'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(windfallService.ofYear('FR', '2025')[0].windfall.declared).toBe(true);
        const earlier = screen.getByText('tax:windfall.earlier').parentElement as HTMLElement;
        expect(within(earlier).getAllByRole('listitem')).toHaveLength(1);
    });
});
