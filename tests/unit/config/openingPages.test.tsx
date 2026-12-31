/** A page asks at once for everything it is made of, and a click is answered at once (TGLA-449). */
import React from 'react';
import { Link } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { asked } = vi.hoisted(() => ({ asked: [] as string[] }));
const Through = vi.hoisted(() => ({ children }: { children?: React.ReactNode }) => children);
vi.mock('../../../src/context/AuthProvider', () => ({ AuthProvider: Through }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', preferences: {} }, isLoading: false }) }));
vi.mock('../../../src/context/DataContext', () => ({ DataProvider: Through, useData: () => ({}) }));
vi.mock('../../../src/components/Layout', () => ({ default: ({ children }: { children?: React.ReactNode }) => <><Link to="/progress">menu</Link>{children}</> }));
vi.mock('../../../src/components/security/VaultGate', () => ({ VaultGate: Through }));
vi.mock('../../../src/components/ConsentGatedAnalytics', () => ({ ConsentGatedAnalytics: () => null }));
vi.mock('../../../src/pages/Notifications', () => ({ default: () => <h1>Alerts</h1> }));
vi.mock('../../../src/pages/Progress', () => ({ default: () => <h1>Progress</h1> }));
// The frame never arrives: what is asked meanwhile did not wait for it
vi.mock('../../../src/pages/cashflow/CashflowLayout', () => { asked.push('frame'); return new Promise(() => undefined); });
vi.mock('../../../src/pages/cashflow/CashflowBudgets', () => { asked.push('budgets'); return { default: () => null }; });

import App from '../../../src/App';
import { preloadAppPage } from '../../../src/appPages';

/** React decides by itself when it draws, as in a browser: `act` would hide what waits for its turn */
const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe('opening a page', () => {
    beforeEach(() => { environment.IS_REACT_ACT_ENVIRONMENT = false; });
    afterEach(() => { environment.IS_REACT_ACT_ENVIRONMENT = true; });

    it('asks for a section of the cash flow along with the frame that shows it', async () => {
        window.history.pushState({}, '', '/cashflow/budgets');
        render(<App />);
        await waitFor(() => expect(asked).toEqual(expect.arrayContaining(['frame', 'budgets'])));
    });

    it('shows the page of a link within the click, so that no counter or chart that moves can come first', async () => {
        await Promise.all([preloadAppPage('/notifications'), preloadAppPage('/progress')]);
        window.history.pushState({}, '', '/notifications');
        render(<App />);
        expect(await screen.findByRole('heading', { name: 'Alerts' })).toBeInTheDocument();
        screen.getByRole('link', { name: 'menu' }).click();
        await Promise.resolve();
        expect(screen.getByRole('heading').textContent).toBe('Progress');
    });
});
