/** The latest alerts on the dashboard: they arrive after the rest of the page (TGLA-445). */
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from '../../../../src/types';
import '../../../../src/i18n';

const data = vi.hoisted(() => ({ current: {} as { alerts: unknown[]; isLoadingAlerts: boolean; markAlertAsRead: (id: string) => void } }));
vi.mock('../../../../src/context/AlertsContext', () => ({ useAlerts: () => data.current }));

import { RecentAlertsCard } from '../../../../src/components/notifications/RecentAlertsCard';

const alert = (id: string, more: Partial<Alert> = {}): Alert => ({ id, type: 'info', title: `Title ${id}`, message: `Message ${id}`, date: '2026-12-30T10:00:00.000Z', read: false, ...more });
const Address = (): React.ReactElement => <output data-testid="address">{useLocation().pathname}</output>;
const show = () => render(<MemoryRouter><RecentAlertsCard animated /><Address /></MemoryRouter>);

describe('recent alerts of the dashboard', () => {
    const markAlertAsRead = vi.fn<(id: string) => void>();
    beforeEach(() => {
        markAlertAsRead.mockReset();
        data.current = { alerts: [], isLoadingAlerts: false, markAlertAsRead };
    });

    it('says that there is none only once the alerts were read', () => {
        data.current.isLoadingAlerts = true;
        const view = show();
        expect(screen.getByRole('heading', { name: 'Recent Alerts' })).toBeInTheDocument();
        expect(screen.getByTestId('skeleton-region')).toBeInTheDocument();
        expect(screen.queryByText('No recent alerts')).toBeNull();
        view.unmount();

        data.current.isLoadingAlerts = false;
        show();
        expect(screen.queryByTestId('skeleton-region')).toBeNull();
        expect(screen.getByText('No recent alerts')).toBeInTheDocument();
    });

    it('lists the three latest, and opens the page of the one that is clicked', () => {
        data.current.alerts = [alert('1', { actionUrl: '/tax' }), alert('2', { read: true }), alert('3'), alert('4')];
        show();
        expect(screen.getAllByText(/^Title/).map(({ textContent }) => textContent)).toEqual(['Title 1', 'Title 2', 'Title 3']);
        fireEvent.click(screen.getByText('Title 1'));
        expect(markAlertAsRead.mock.calls).toEqual([['1']]);
        expect(screen.getByTestId('address')).toHaveTextContent('/tax');
        fireEvent.click(screen.getAllByRole('button', { name: 'Review' })[1]);
        expect(markAlertAsRead).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('address')).toHaveTextContent('/notifications');
    });
});
