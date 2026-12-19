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
    useData: () => ({ positions: mockState.positions, isLoading: false }),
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

    it('starts from the portfolio value, with My portfolio as the reference and the default scenarios', async () => {
        renderPage();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Wealth projection');
        const initial = await screen.findByLabelText('Starting amount');
        expect(initial).toHaveValue('25000');
        const table = screen.getByRole('table');
        expect(within(table).getByText('My portfolio')).toBeInTheDocument();
        expect(within(table).getByText('Livret A')).toBeInTheDocument();
        expect(within(table).getByText('Bank managed, dynamic')).toBeInTheDocument();
        expect(within(table).queryByText('World ETF in a PEA')).not.toBeInTheDocument();
        expect(screen.getByTestId('projection-summary')).toHaveTextContent('Net value in 20 years');
        expect(screen.getByText(/not a forecast or investment advice/)).toBeInTheDocument();
    });

    it('uses number fields with − and + buttons instead of a slider', async () => {
        renderPage();
        const years = await screen.findByLabelText('Length');
        expect(document.querySelector('input[type="range"]')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Increase Length' }));
        expect(years).toHaveValue('21');
        fireEvent.click(screen.getByRole('button', { name: 'Decrease Length' }));
        fireEvent.click(screen.getByRole('button', { name: 'Decrease Length' }));
        expect(years).toHaveValue('19');
    });

    it('projects the own allocation with a return per asset class held', async () => {
        renderPage();
        await screen.findByLabelText('Starting amount');
        const section = screen.getByTestId('projection-allocation');
        expect(within(section).getByText('Weighted return: 6 % a year before fees')).toBeInTheDocument();
        fireEvent.change(within(section).getByLabelText('ETFs return'), { target: { value: '8' } });
        expect(within(section).getByText('Weighted return: 8 % a year before fees')).toBeInTheDocument();
        await waitFor(async () => {
            const saved = await projectionService.getSettings();
            expect(saved?.allocation).toMatchObject({ returns: { ETFs: 8 }, blendedReturnPct: 8 });
        });
    });

    it('shows the gap with the reference on every other row and no "optimise" cards', async () => {
        renderPage();
        await screen.findByLabelText('Starting amount');
        const rows = within(screen.getByRole('table')).getAllByRole('row');
        const livret = rows.find(row => row.textContent?.includes('Livret A'));
        expect(livret?.textContent).toMatch(/[−-]\s?€|€\s?[−-]|-/);
        expect(screen.queryByText(/Lower the fees/i)).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /Analyse my fees/ })).not.toBeInTheDocument();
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

    it('estimates the retirement age per scenario and saves the inputs', async () => {
        renderPage();
        await screen.findByLabelText('Starting amount');
        const section = screen.getByTestId('projection-retirement');
        expect(within(section).getByRole('heading', { name: 'When could you retire?' })).toBeInTheDocument();
        expect(within(section).getByTestId('retirement-age-my_allocation')).toHaveTextContent(/^At \d+, in \d+ years?$|Not before 75/);
        fireEvent.change(within(section).getByLabelText('Your age'), { target: { value: '50' } });
        fireEvent.change(within(section).getByLabelText('Monthly income wanted (today’s €)'), { target: { value: '50' } });
        expect(within(section).getByTestId('retirement-age-my_allocation')).toHaveTextContent('Already within reach');
        await waitFor(async () => {
            const saved = await projectionService.getSettings();
            expect(saved?.retirement).toMatchObject({ currentAge: 50, monthlyIncome: 50 });
        });
    });

    it('explains the PEA ceiling with the year it is reached', async () => {
        renderPage();
        await screen.findByLabelText('Starting amount');
        fireEvent.click(screen.getByRole('button', { name: /World ETF in a PEA/ }));
        fireEvent.change(screen.getByLabelText('Paid in each month'), { target: { value: '2000' } });
        expect(await screen.findByRole('note')).toHaveTextContent(/A PEA accepts at most .* the ceiling is reached after 6 years/);
    });

    it('sits under Analyses at /analytics/projection', async () => {
        const { readFileSync } = await import('node:fs');
        const app = readFileSync(`${process.cwd()}/src/App.tsx`, 'utf8');
        expect(app).toContain('path="/analytics/projection"');
        expect(app).not.toContain('path="/projection"');
    });
});
