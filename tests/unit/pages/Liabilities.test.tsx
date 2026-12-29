/** Loans page with rents (Epic E57): the asset a loan financed can be changed later, and rents count for 70 % of income. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../src/i18n';

vi.mock('../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../src/services/currencyService', () => ({ currencyService: { getExchangeRates: async () => ({}), convertAmount: (amount: number) => amount } }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { language: 'en', currency: 'EUR' } } }) }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ positions: [{ id: 'p', instrumentId: 'studio', instrument: 'Studio', symbol: 'STUDIO', quantity: 1, marketValue: 80_000, currency: 'EUR' }] }) }));

import { db } from '../../../src/services/db';
import { liabilityService } from '../../../src/services/liabilities/liabilityService';
import Liabilities from '../../../src/pages/liabilities/Liabilities';

const show = async (): Promise<void> => {
    render(<MemoryRouter><Liabilities /></MemoryRouter>);
    await screen.findAllByText('Studio loan');
};

beforeEach(async () => {
    localStorage.clear();
    db.saveLiabilities([]);
    db.saveInstruments([{ id: 'studio', name: 'Studio', type: 'real_estate', marketIdentifier: { symbol: 'STUDIO' }, denominationCurrency: 'EUR' } as never]);
    vi.spyOn(liabilityService, 'getMarketRate').mockResolvedValue(null);
    vi.spyOn(liabilityService, 'getCashflowIncome').mockResolvedValue({ other: 2_000, rents: 500 });
    await liabilityService.create({ name: 'Studio loan', kind: 'amortizing', currency: 'EUR', principal: 120_000, annualRate: 0, startDate: '2026-01-01', durationMonths: 240, share: 1 });
});

describe('Loans page', () => {
    it('counts 70 % of the rents in the income, and says that banks do so', async () => {
        await show();
        // 500 a month over 2 000 + 70 % of 500
        await waitFor(() => expect(within(screen.getByTestId('debt-ratio')).getByLabelText(/21\.3\s?%/)).toBeTruthy());
        expect(within(screen.getByTestId('income-card')).getByText('€2,500')).toBeTruthy();
        expect(within(screen.getByTestId('income-card')).getByText(/70\s?%/).textContent).toContain('€500');
    });

    it('lets the financed asset be chosen after the loan was recorded', async () => {
        await show();
        fireEvent.click(screen.getAllByText('Studio loan')[0]);
        const detail = await screen.findByTestId('liability-detail');
        fireEvent.change(within(detail).getByLabelText('Asset financed'), { target: { value: 'studio' } });
        await waitFor(() => expect(db.getLiabilities()[0].linkedInstrumentId).toBe('studio'));
        fireEvent.change(within(detail).getByLabelText('Asset financed'), { target: { value: '' } });
        await waitFor(() => expect(db.getLiabilities()[0].linkedInstrumentId).toBeUndefined());
    });
});
