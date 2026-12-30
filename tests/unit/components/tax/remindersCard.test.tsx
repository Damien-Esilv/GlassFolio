/** « To do » on the tax page (TGLA-404): what, by when, where to do it, and a button once it is done. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => [key, ...Object.values(params ?? {})].join(' '), i18n: { language: 'en', exists: () => true } }) }));
const service = vi.hoisted(() => ({ list: vi.fn(), complete: vi.fn() }));
vi.mock('../../../../src/services/tax/reminders/reminderService', () => ({ taxReminderService: service }));

import { RemindersCard } from '../../../../src/components/tax/RemindersCard';

const wedding = { id: 'frUnion:2026-06-01', key: 'frUnion', params: { date: '2026-06-01' }, by: '2026-07-31', late: false, officialUrl: 'https://www.impots.gouv.fr/' };
const gift = { id: 'windfall:g', key: 'windfall', params: { date: '2026-04-01' }, by: '2026-05-01', late: true, amount: 5000, body: { key: 'tax:windfall.declare.familyGift' }, page: '/tax/prepare?year=2026' };
const show = () => render(<MemoryRouter><RemindersCard profile={{ jurisdiction: 'FR' } as never} currency="EUR" /></MemoryRouter>);

beforeEach(() => { service.list.mockReset(); service.complete.mockReset().mockResolvedValue(true); });

describe('RemindersCard', () => {
    it('says what to do and by when, late or not, with a way there', async () => {
        service.list.mockResolvedValue([gift, wedding]);
        show();
        expect(await screen.findByText('tax:reminders.items.frUnion.title June 1, 2026')).toBeInTheDocument();
        expect(screen.getByText('tax:reminders.by July 31, 2026')).toBeInTheDocument();
        expect(screen.getByText('tax:reminders.late May 1, 2026')).toBeInTheDocument();
        expect(screen.getByText('tax:windfall.declare.familyGift')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /tax:reminders\.open/ })).toHaveAttribute('href', '/tax/prepare?year=2026');
        expect(screen.getByRole('link', { name: /tax:reminders\.official/ })).toHaveAttribute('href', 'https://www.impots.gouv.fr/');
    });

    it('says what a date of an estate is worth, from when, and whom it is about', async () => {
        const renewed = {
            id: 'x:frGiftRenewed:main:kid:2026-06-01', key: 'frGiftRenewed', params: { date: '2011-06-01', years: 15, amount: 50_000, who: 'Monique', name: '@you' }, late: false, ahead: true,
            since: '2026-06-01', saving: 10_500, after: { count: 15, unit: 'years' }, tax: { before: 131_512, after: 116_512 }, page: '/tax/estate?step=savings&who=x:main',
        };
        service.list.mockResolvedValue([renewed]);
        show();
        // The title names the relative it is about, and « you » in the words of the language
        expect(await screen.findByText(/^tax:reminders\.named .*Monique tax:reminders\.people\.you frGiftRenewed$/)).toBeInTheDocument();
        expect(screen.getByText('tax:reminders.since June 1, 2026')).toBeInTheDocument();
        expect(screen.getByText('tax:reminders.worth.savingAfter.years €10,500 15')).toBeInTheDocument();
        expect(screen.getByText('tax:reminders.worth.tax €131,512 €116,512')).toBeInTheDocument();
    });

    it('warns of a last day within a year, not of one years away', async () => {
        const later = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
        service.list.mockResolvedValue([{ ...wedding, by: later(60) }, { ...wedding, id: 'far', by: later(3_000) }]);
        show();
        const [near, far] = await screen.findAllByText(/^tax:reminders\.by /);
        expect(near).toHaveClass('text-warning');
        expect(far).toHaveClass('text-secondary');
    });

    it('takes one off once done, and says when it could not', async () => {
        service.list.mockResolvedValueOnce([wedding]).mockResolvedValue([]);
        show();
        service.complete.mockResolvedValueOnce(false);
        fireEvent.click(await screen.findByRole('button', { name: /tax:reminders\.doneNamed/ }));
        expect(await screen.findByRole('alert')).toHaveTextContent('tax:reminders.failed');
        fireEvent.click(screen.getByRole('button', { name: /tax:reminders\.doneNamed/ }));
        await waitFor(() => expect(screen.queryByText(/frUnion/)).not.toBeInTheDocument());
        expect(service.complete).toHaveBeenCalledWith(expect.anything(), 'frUnion:2026-06-01');
    });

    it('stays away when there is nothing to do', async () => {
        service.list.mockResolvedValue([]);
        const { container } = show();
        await waitFor(() => expect(service.list).toHaveBeenCalled());
        expect(container).toBeEmptyDOMElement();
    });
});
