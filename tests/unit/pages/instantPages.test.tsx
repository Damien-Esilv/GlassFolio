/**
 * Pages laid out at once (E53, TGLA-347): while their data is still on its way, a page already shows its title
 * and card titles, the waiting parts are skeletons, and no full-screen spinner or orb is shown.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom/vitest';
import i18n from '../../../src/i18n';

vi.mock('../../../src/components/ui/AppThinkingOrb', () => {
    const Orb = (): React.ReactElement => <div data-testid="orb" />;
    return { AppThinkingOrb: Orb, default: Orb };
});
vi.mock('../../../src/context/AuthContext', () => ({
    useAuth: () => ({ user: { id: 'u1', preferences: { language: 'en', currency: 'EUR' } } }),
}));
vi.mock('../../../src/context/DataContext', () => ({
    useData: () => ({
        transactions: [], xpEvents: [], positions: [], alerts: [], goals: [], achievements: [],
        markAlertAsRead: vi.fn(), refreshData: vi.fn(), isLoading: true,
    }),
}));
vi.mock('../../../src/services/portfolioService', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/services/portfolioService')>();
    // The summary never arrives: the page must stay laid out meanwhile
    return { ...actual, portfolioService: { ...actual.portfolioService, getDashboardSummary: () => new Promise(() => undefined) } };
});
vi.mock('../../../src/services/projection/projectionService', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/services/projection/projectionService')>();
    return { ...actual, projectionService: { ...actual.projectionService, getSettings: () => new Promise(() => undefined) } };
});
vi.mock('../../../src/services/gamificationService', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/services/gamificationService')>();
    return { ...actual, gamificationService: { ...actual.gamificationService, recordDashboardVisit: () => Promise.resolve() } };
});

import Dashboard from '../../../src/pages/Dashboard';
import Projection from '../../../src/pages/projection/Projection';

const expectSkeletonOnly = (): void => {
    expect(screen.getByTestId('skeleton-region')).toHaveAttribute('aria-busy', 'true');
    expect(document.querySelector('[data-skeleton]')).not.toBeNull();
    // No orb, and "Loading" only for screen readers
    expect(screen.queryByTestId('orb')).toBeNull();
    expect(screen.getByText('Loading...', { selector: '.sr-only' })).toBeInTheDocument();
};

describe('pages laid out at once (TGLA-347)', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('en');
    });

    it('Dashboard shows its card titles while the summary loads', () => {
        render(<MemoryRouter><Dashboard /></MemoryRouter>);
        expect(screen.getByText(i18n.t('dashboard:totalPortfolioValue'))).toBeInTheDocument();
        expect(screen.getByText(i18n.t('dashboard:assetAllocation'))).toBeInTheDocument();
        expect(screen.getByText(i18n.t('dashboard:bestPerformer'))).toBeInTheDocument();
        expect(screen.getByText(i18n.t('dashboard:worstPerformer'))).toBeInTheDocument();
        expectSkeletonOnly();
    });

    it('Projection shows its title while the settings load', () => {
        render(<MemoryRouter><Projection /></MemoryRouter>);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Wealth projection');
        expect(screen.getByTestId('skeleton-region')).toHaveAttribute('aria-busy', 'true');
        expect(document.querySelector('[data-skeleton]')).not.toBeNull();
        expect(screen.queryByTestId('orb')).toBeNull();
    });
});
