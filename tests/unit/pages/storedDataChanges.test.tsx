/** A page that asks a service for its figures asks again when what is stored changed, and only then (TGLA-448). */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Liability } from '../../../src/types/liabilities';

const context = vi.hoisted(() => ({
    data: { transactions: [], xpEvents: [], positions: [], goals: [], achievements: [], revision: 1, visitDashboard: () => Promise.resolve() },
    user: { id: 'u', preferences: { language: 'en', currency: 'EUR', fiscalProfile: { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } } } } },
}));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: context.user }) }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => context.data }));
vi.mock('../../../src/context/AlertsContext', () => ({ useAlerts: () => ({ alerts: [], isLoadingAlerts: false }) }));

import { AccountsTab } from '../../../src/components/accounts/AccountsTab';
import { ConnectionsTab } from '../../../src/components/connections/ConnectionsTab';
import CashflowWidget from '../../../src/components/dashboard/CashflowWidget';
import NetWorthWidget from '../../../src/components/dashboard/NetWorthWidget';
import { RentsPanel } from '../../../src/components/rentals/RentsPanel';
import { CashflowTaxCard } from '../../../src/components/tax/CashflowTaxCard';
import { useDeclaration } from '../../../src/hooks/useDeclaration';
import { useTaxReport } from '../../../src/hooks/useTaxReport';
import CashflowLayout from '../../../src/pages/cashflow/CashflowLayout';
import Dashboard from '../../../src/pages/Dashboard';
import Liabilities from '../../../src/pages/liabilities/Liabilities';
import PortfolioPerformance from '../../../src/pages/PortfolioPerformance';
import RealizedUnrealizedPL from '../../../src/pages/RealizedUnrealizedPL';
import Transactions from '../../../src/pages/Transactions';
import { accountManagementService } from '../../../src/services/accountManagementService';
import { cashflowService } from '../../../src/services/cashflow/cashflowService';
import { cashflowTaxService } from '../../../src/services/cashflow/cashflowTaxService';
import { connectionService } from '../../../src/services/connectors/connectionService';
import { db } from '../../../src/services/db';
import { liabilityService } from '../../../src/services/liabilities/liabilityService';
import { rentService } from '../../../src/services/portfolio/rentService';
import { portfolioService } from '../../../src/services/portfolioService';
import { declarationService } from '../../../src/services/tax/declaration/declarationService';
import { taxReportService } from '../../../src/services/tax/taxReportService';
import { transactionService } from '../../../src/services/transactionService';
import type { DashboardSummary } from '../../../src/types/domain';
import type { FiscalProfile } from '../../../src/types/types.backend';

const LOAN: Liability = {
    id: 'loan', ownerId: 'u', name: 'House', kind: 'amortizing', currency: 'EUR', principal: 100_000, annualRate: 0.03,
    startDate: '2024-01-05', durationMonths: 240, share: 1, events: [], createdAt: '2024-01-05', updatedAt: '2024-01-05',
};
/** The answer never comes: what counts is the question */
const waiting = (): Promise<never> => new Promise(() => undefined);
const profile = context.user.preferences.fiscalProfile as FiscalProfile;
const NetWorth = (): React.ReactElement => <NetWorthWidget currency="EUR" locale="en-US" />;
const CashflowCard = (): React.ReactElement => <CashflowWidget currency="EUR" locale="en-US" />;
const Credits = (): React.ReactElement => <CashflowTaxCard year="2025" profile={profile} currency="EUR" />;
const Report = (): null => { useTaxReport(); return null; };
const Return = (): null => { useDeclaration('2025', profile, true); return null; };

afterEach(() => { vi.restoreAllMocks(); });

describe('figures that a page asks a service for', () => {
    it.each([
        ['the dashboard', Dashboard, () => vi.spyOn(portfolioService, 'getDashboardSummary').mockImplementation(waiting)],
        ['the performance', PortfolioPerformance, () => vi.spyOn(portfolioService, 'getDashboardSummary').mockImplementation(waiting)],
        ['the gains and losses', RealizedUnrealizedPL, () => vi.spyOn(portfolioService, 'getRealizedPL').mockImplementation(waiting)],
        ['the net worth card', NetWorth, () => vi.spyOn(liabilityService, 'getNetWorth').mockImplementation(waiting)],
        ['the cash flow', CashflowLayout, () => vi.spyOn(cashflowService, 'getSummary').mockImplementation(waiting)],
        // It can show the operations of the bank, which the list of the contexts leaves out
        ['the operations', Transactions, () => vi.spyOn(transactionService, 'getTransactions').mockImplementation(waiting)],
        ['the cash flow card', CashflowCard, () => vi.spyOn(cashflowService, 'getSummary').mockImplementation(waiting)],
        ['the loans', Liabilities, () => vi.spyOn(liabilityService, 'list').mockImplementation(waiting)],
        ['the rents', RentsPanel, () => vi.spyOn(rentService, 'list').mockImplementation(waiting)],
        ['a tax report', Report, () => vi.spyOn(taxReportService, 'getTaxReport').mockImplementation(waiting)],
        ['a tax return', Return, () => vi.spyOn(declarationService, 'load').mockImplementation(waiting)],
        ['the tax reductions', Credits, () => vi.spyOn(cashflowTaxService, 'getTaxItems').mockImplementation(waiting)],
        ['the connections', ConnectionsTab, () => vi.spyOn(connectionService, 'listConnections').mockImplementation(waiting)],
        ['the accounts', AccountsTab, () => vi.spyOn(accountManagementService, 'listInstitutions').mockImplementation(waiting)],
    ])('are asked for again when the stored data changed: %s', async (_name, Page, watch) => {
        db.saveLiabilities([LOAN]);
        const asked = watch();
        const App = (): React.ReactElement => <MemoryRouter><Routes><Route path="*" element={<Page />} /></Routes></MemoryRouter>;
        const view = render(<App />);
        await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));

        context.data = { ...context.data };
        view.rerender(<App />);
        await new Promise(resolve => setTimeout(resolve, 50));
        expect(asked).toHaveBeenCalledTimes(1);

        context.data = { ...context.data, revision: context.data.revision + 1 };
        view.rerender(<App />);
        await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    });

    it.each([
        ['the dashboard', Dashboard],
        ['the performance', PortfolioPerformance],
    ])('are those of the last period chosen, even when the answer to the one before comes after: %s', async (_name, Page) => {
        const answers = new Map<string, (summary: DashboardSummary) => void>();
        vi.spyOn(portfolioService, 'getDashboardSummary').mockImplementation((range = '') => new Promise(resolve => { answers.set(range, resolve); }));
        const answer = (range: string, totalValue: number): Promise<void> => act(async () => answers.get(range)?.({ totalValue, totalCost: 0, totalPL: 0, plPercent: 0, chartData: [] }));
        const { container } = render(<MemoryRouter><Page /></MemoryRouter>);
        await waitFor(() => expect(answers.has('1Y')).toBe(true));
        await answer('1Y', 100);

        // The first one: the performance has a second choice of period, further down
        const choose = (range: string): void => { fireEvent.click(screen.getAllByRole('button', { name: range })[0]); };
        choose('ALL');
        choose('1M');
        await waitFor(() => expect(answers.has('1M')).toBe(true));
        await answer('1M', 1111);
        await answer('ALL', 9999);

        // `data-final`: the figure a counter moves to
        expect(container.querySelector('[data-final="€1,111.00"]')).not.toBeNull();
        expect(container.querySelector('[data-final="€9,999.00"]')).toBeNull();
    });
});
