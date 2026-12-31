/** The buttons that a notification runs in place (TGLA-282): their code comes with the first click (TGLA-443). */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from '../../../../src/types';
import '../../../../src/i18n';

const data = vi.hoisted(() => ({ deleteAlert: vi.fn(async (_id: string) => undefined), refreshData: vi.fn(async () => undefined) }));
vi.mock('../../../../src/context/AlertsContext', () => ({ useAlerts: () => ({ deleteAlert: data.deleteAlert }) }));
vi.mock('../../../../src/context/DataContext', () => ({ useData: () => ({ refreshData: data.refreshData }) }));
const service = vi.hoisted(() => ({ keepCurrentValue: vi.fn(), stopReminders: vi.fn() }));

import { AlertQuickActions } from '../../../../src/components/notifications/AlertQuickActions';

const alert: Alert = { id: 'a', type: 'info', title: 'Value the flat again', message: '', date: '2026-12-30T10:00:00.000Z', read: false, quickActions: ['revaluation_keep', 'revaluation_off'], params: { instrumentId: 'flat' } };
const click = (name: string): void => { fireEvent.click(screen.getByRole('button', { name })); };

describe('actions of a notification', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.doMock('../../../../src/services/portfolio/revaluationReminders', () => ({ revaluationReminderService: service }));
    });

    it('keeps the value, then puts the notification away', async () => {
        service.keepCurrentValue.mockResolvedValue({ success: true });
        const onDone = vi.fn();
        render(<AlertQuickActions alert={alert} onDone={onDone} />);
        click('Keep the value');
        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        expect(service.keepCurrentValue.mock.calls).toEqual([['flat']]);
        expect(data.deleteAlert.mock.calls).toEqual([['a']]);
        expect(data.refreshData).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['the asset is gone', () => service.keepCurrentValue.mockResolvedValue({ success: false, error: 'instrument_not_found' })],
        ['the network is cut', () => service.keepCurrentValue.mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'))],
    ])('says so when %s, and leaves the notification for another try', async (_case, happen) => {
        happen();
        render(<AlertQuickActions alert={alert} />);
        click('Keep the value');
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(data.deleteAlert).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Keep the value' })).toBeEnabled();
    });
});
