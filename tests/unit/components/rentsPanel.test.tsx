/**
 * The "Rents" tab (Epic E57): what each let property brings in and costs, its months, and the question asked when a rent
 * did not come. What the bank shows and what is only expected are always named.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../src/pages/cashflow/cashflowI18n';
import type { RentedAsset } from '../../../src/services/portfolio/rentService';

const mocks = vi.hoisted(() => ({ list: vi.fn(), decide: vi.fn(), markVacant: vi.fn(), linkToAsset: vi.fn(), loans: vi.fn(), refreshData: vi.fn() }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { language: 'en', currency: 'EUR' } } }) }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ refreshData: mocks.refreshData }) }));
vi.mock('../../../src/services/portfolio/rentService', () => ({ rentService: { list: mocks.list, decide: mocks.decide, markVacant: mocks.markVacant } }));
vi.mock('../../../src/services/liabilities/liabilityService', () => ({ liabilityService: { list: mocks.loans, linkToAsset: mocks.linkToAsset } }));

import { RentsPanel } from '../../../src/components/rentals/RentsPanel';

const studio: RentedAsset = {
    instrumentId: 'studio', name: 'Studio', currency: 'EUR', nature: 'apartment', use: 'long_let', share: 1, tenancy: { monthlyRent: 480, monthlyCharges: 40, dueDay: 5 },
    months: [
        { month: '2026-02', dueDate: '2026-02-05', expected: 520, received: 520, status: 'received', operationIds: ['a'] },
        { month: '2026-03', dueDate: '2026-03-05', expected: 520, received: 0, status: 'missing', operationIds: [] },
    ],
    income: { monthly: 520, origin: 'bank', receivedTotal: 520, expectedTotal: 1040, monthsReceived: 1 },
    paidOut: true, loans: [{ id: 'loan', name: 'Studio loan', monthlyPayment: 427.08, remaining: 60_000 }], costsYear: '2025',
    balance: { rent: 520, loanPayment: 427.08, costs: 80.83, effort: -12.09, selfFinancing: 121.8, paysForItself: true },
};
const show = async (assets: RentedAsset[]): Promise<void> => {
    mocks.list.mockResolvedValue(assets);
    render(<MemoryRouter><RentsPanel /></MemoryRouter>);
    await screen.findByRole('heading', { name: assets[0]?.name ?? 'No let property yet' });
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.loans.mockResolvedValue([]);
    mocks.decide.mockResolvedValue(true);
});

describe('RentsPanel', () => {
    it('says that the property pays for itself, and where the figure comes from', async () => {
        await show([studio]);
        const card = screen.getByTestId('rented-studio');
        expect(within(card).getByText(/pays for itself/i).textContent).toContain('€12');
        expect(within(card).getByText('From your bank')).toBeTruthy();
        expect(within(card).getByText(/121\.8\s?%/)).toBeTruthy();
    });

    it('says what the user adds each month otherwise, and that an estimate is one', async () => {
        await show([{ ...studio, income: { ...studio.income!, origin: 'estimate' }, balance: { ...studio.balance, effort: 180, paysForItself: false } }]);
        const card = screen.getByTestId('rented-studio');
        expect(within(card).getByText(/you add/i).textContent).toContain('€180');
        expect(within(card).getByText('Estimated')).toBeTruthy();
    });

    it('asks about the rent that did not come and keeps the answer', async () => {
        await show([studio]);
        expect(screen.getByRole('group', { name: /March 2026/ })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'It is late' }));
        await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith('studio', '2026-03', 'late'));
        expect(mocks.list).toHaveBeenCalledTimes(2);
    });

    it('offers to mark the property as empty once the tenant has left, and never does it alone', async () => {
        await show([{ ...studio, months: [studio.months[0], { ...studio.months[1], status: 'tenant_left' }] }]);
        expect(mocks.markVacant).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Mark the property as empty' }));
        await waitFor(() => expect(mocks.markVacant).toHaveBeenCalledWith('studio'));
    });

    it('links a loan to the property', async () => {
        mocks.loans.mockResolvedValue([{ liability: { id: 'free', name: 'Free loan' } }, { liability: { id: 'loan', name: 'Studio loan', linkedInstrumentId: 'studio' } }]);
        await show([studio]);
        fireEvent.change(await screen.findByLabelText('Link a loan'), { target: { value: 'free' } });
        await waitFor(() => expect(mocks.linkToAsset).toHaveBeenCalledWith('free', 'studio'));
        fireEvent.click(screen.getByRole('button', { name: 'Unlink Studio loan' }));
        await waitFor(() => expect(mocks.linkToAsset).toHaveBeenCalledWith('loan', null));
    });

    it('says how SCPI income is held when it is not paid out', async () => {
        const parts: RentedAsset = { ...studio, instrumentId: 'parts', name: 'Parts', nature: 'scpi', use: undefined, tenancy: undefined, months: [], share: 50, paidOut: false, loans: [], scpi: { holding: 'life_insurance' }, income: { ...studio.income!, monthly: 50, origin: 'estimate' } };
        await show([parts]);
        expect(screen.getByText(/stays in the contract/i)).toBeTruthy();
    });

    it('never asks for the costs of SCPI parts: the company took them off already', async () => {
        await show([{ ...studio, instrumentId: 'parts', name: 'Parts', nature: 'scpi', use: undefined, tenancy: undefined, months: [], share: 40, loans: [], costsYear: undefined, scpi: { holding: 'direct' }, income: { ...studio.income!, monthly: 32 }, balance: { ...studio.balance, rent: 32, loanPayment: 0, costs: 0, effort: -32, selfFinancing: null } }]);
        const card = screen.getByTestId('rented-parts');
        expect(within(card).getByText(/€32 a month/).textContent).toMatch(/costs of the company/i);
        expect(card.textContent).not.toMatch(/enter its costs|letting/i);
    });

    it('explains what to do when nothing is let', async () => {
        await show([]);
        expect(screen.getByRole('link', { name: 'Open my assets' }).getAttribute('href')).toBe('/positions');
    });
});
