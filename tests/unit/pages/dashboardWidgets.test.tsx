/** Two cards of the dashboard are downloaded after it (TGLA-443): without a network, only the missing one is missing. */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import i18n from '../../../src/i18n';

vi.mock('../../../src/context/AuthContext', () => ({
    useAuth: () => ({ user: { id: 'u1', preferences: { language: 'en', currency: 'EUR' } } }),
}));
vi.mock('../../../src/context/DataContext', () => {
    const data = { transactions: [], xpEvents: [], positions: [], goals: [], achievements: [], visitDashboard: vi.fn() };
    return { useData: () => data };
});
vi.mock('../../../src/context/AlertsContext', () => ({ useAlerts: () => ({ alerts: [], isLoadingAlerts: false }) }));
vi.mock('../../../src/components/dashboard/CashflowWidget', () => { throw new TypeError('Failed to fetch dynamically imported module'); });
vi.mock('../../../src/components/dashboard/NetWorthWidget', () => ({ default: (): React.ReactElement => <p>Net worth card</p> }));

import Dashboard from '../../../src/pages/Dashboard';

describe('cards of the dashboard that are downloaded after it', () => {
    it('keeps the rest of the page when one of them cannot be downloaded', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        render(<MemoryRouter><Dashboard /></MemoryRouter>);
        expect(await screen.findByText('Net worth card', undefined, { timeout: 6000 })).toBeInTheDocument();
        expect(screen.getByText(i18n.t('dashboard:totalPortfolioValue'))).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    }, 8000);
});
