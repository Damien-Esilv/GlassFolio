import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom/vitest';
import i18n from '../../../src/i18n';
import Projection from '../../../src/pages/projection/Projection';
import { appStorage } from '../../../src/services/storage/appStorage';
import { projectionService } from '../../../src/services/projection/projectionService';

const mockState = vi.hoisted(() => ({
    positions: [
        { id: 'p1', instrument: 'World ETF', symbol: 'WPEA', quantity: 100, avgCost: 5, lastPrice: 6, marketValue: 25_000, unrealizedPL: 0, unrealizedPLPercent: 0, currency: 'EUR', type: 'ETF' },
    ],
}));

vi.mock('../../../src/context/AuthContext', () => ({
    useAuth: () => ({ user: { preferences: { language: 'en', currency: 'EUR' } } }),
}));
vi.mock('../../../src/context/DataContext', () => ({
    useData: () => ({ positions: mockState.positions }),
}));
vi.mock('recharts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('recharts')>();
    return { ...actual, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div style={{ width: 600, height: 300 }}>{children}</div> };
});

const renderPage = () => render(<MemoryRouter><Projection /></MemoryRouter>);

describe('<Projection /> (E43, TGLA-320, TGLA-323)', () => {
    beforeEach(async () => {
        appStorage.clear();
        await i18n.changeLanguage('en');
    });

    it('starts from the portfolio value, shows the header with its bar and the default scenarios', async () => {
        renderPage();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Wealth projection');
        const initial = await screen.findByLabelText('Starting amount');
        expect(initial).toHaveValue('25000');
        const table = screen.getByRole('table');
        expect(within(table).getByText('World ETF in a PEA')).toBeInTheDocument();
        expect(within(table).getByText('Bank managed, dynamic')).toBeInTheDocument();
        expect(within(table).queryByText('Fonds euros')).not.toBeInTheDocument();
        expect(screen.getByText(/not a forecast or investment advice/)).toBeInTheDocument();
    });

    it('adds a scenario, keeps at least one, and saves the assumptions', async () => {
        renderPage();
        await screen.findByLabelText('Starting amount');
        fireEvent.click(screen.getByRole('button', { name: /Fonds euros/ }));
        expect(within(screen.getByRole('table')).getByText('Fonds euros')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Paid in each month'), { target: { value: '500' } });
        await waitFor(async () => {
            const saved = await projectionService.getSettings();
            expect(saved?.monthlyContribution).toBe(500);
            expect(saved?.scenarioIds).toContain('fonds_euros');
        });
    });

    it('shows how much cheaper fees and the PEA would bring', async () => {
        renderPage();
        await screen.findByLabelText('Starting amount');
        expect(screen.getByText(/through a low-cost ETF in a PEA instead of a bank managed portfolio/)).toBeInTheDocument();
        expect(screen.getByText(/in a PEA rather than a CTO/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Analyse my fees/ })).toHaveAttribute('href', '/analytics/fees');
    });

    it('estimates the retirement age per scenario and saves the inputs', async () => {
        renderPage();
        await screen.findByLabelText('Starting amount');
        const section = screen.getByTestId('projection-retirement');
        expect(within(section).getByRole('heading', { name: 'When could you retire?' })).toBeInTheDocument();
        expect(within(section).getByTestId('retirement-age-etf_pea')).toHaveTextContent(/^At \d+, in \d+ years?$|Not before 75/);
        fireEvent.change(within(section).getByLabelText('Your age'), { target: { value: '50' } });
        fireEvent.change(within(section).getByLabelText('Monthly income wanted (today’s €)'), { target: { value: '50' } });
        expect(within(section).getByTestId('retirement-age-etf_pea')).toHaveTextContent('Already within reach');
        await waitFor(async () => {
            const saved = await projectionService.getSettings();
            expect(saved?.retirement).toMatchObject({ currentAge: 50, monthlyIncome: 50 });
        });
    });

    it('sits under Analyses at /analytics/projection', async () => {
        const { readFileSync } = await import('node:fs');
        const app = readFileSync(`${process.cwd()}/src/App.tsx`, 'utf8');
        expect(app).toContain('path="/analytics/projection"');
        expect(app).not.toContain('path="/projection"');
    });
});
