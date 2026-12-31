/** The alerts come once the data is on the screen, with their words (TGLA-445). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { Alert } from '../../../src/types';

const account = vi.hoisted(() => ({ user: null as { id: string; email: string; preferences: { currency: string } } | null }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: account.user, updateProfile: async () => undefined }) }));
const words = vi.hoisted(() => ({ loadTexts: vi.fn<(groups: readonly string[]) => Promise<void>>() }));
vi.mock('../../../src/i18n', async importOriginal => ({ ...await importOriginal<typeof import('../../../src/i18n')>(), loadTexts: words.loadTexts }));

import { useAlerts } from '../../../src/context/AlertsContext';
import { DataProvider, useData } from '../../../src/context/DataContext';
import { alertService } from '../../../src/services/alertService';
import { db } from '../../../src/services/db';
import { screenWaitsFor } from '../../../src/services/pagePreloading';
import { portfolioService } from '../../../src/services/portfolioService';

const Page: React.FC = () => {
  const { isLoading } = useData();
  const { alerts, activeToasts, isLoadingAlerts, markAlertAsRead } = useAlerts();
  return (
    <>
      <output data-testid="loading">{String(isLoading)}</output>
      <output data-testid="alerts">{isLoadingAlerts ? 'reading' : alerts.map(({ id, read }) => `${id}${read ? ' read' : ''}`).join(', ')}</output>
      <output data-testid="toasts">{activeToasts.map(({ id }) => id).join(', ')}</output>
      <button onClick={() => void markAlertAsRead('stored')}>read</button>
    </>
  );
};
const shown = (id: string): string => screen.getByTestId(id).textContent ?? '';
const alert = (id: string, more: Partial<Alert> = {}): Alert => ({ id, type: 'info', title: id, message: id, date: '2026-05-10T09:00:00.000Z', read: false, dedupKey: id, ...more });
/** A promise and what settles it */
const later = <T,>(): { promise: Promise<T>; finish: (value: T) => void } => {
  let finish: (value: T) => void = () => undefined;
  return { promise: new Promise<T>(resolve => { finish = resolve; }), finish };
};
const settle = (): Promise<void> => act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });

beforeEach(() => {
  account.user = { id: 'u', email: 'alerts@example.test', preferences: { currency: 'EUR' } };
  words.loadTexts.mockReset().mockResolvedValue(undefined);
  db.saveAlerts([alert('stored', { titleKey: 'tax:reminders.items.familyChange.title' })]);
  vi.spyOn(portfolioService, 'getPositions').mockResolvedValue([]);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('alerts and the first screen', () => {
  it('shows the data, and the alerts already there, without waiting for the new ones', async () => {
    const check = later<Awaited<ReturnType<typeof alertService.evaluateSmartAlerts>>>();
    vi.spyOn(alertService, 'evaluateSmartAlerts').mockReturnValue(check.promise);
    render(<DataProvider><Page /></DataProvider>);
    await waitFor(() => expect(shown('loading')).toBe('false'));
    await waitFor(() => expect(shown('alerts')).toBe('stored'));
    expect(shown('toasts')).toBe('');

    await act(async () => { check.finish({ newAlerts: [alert('new')], allAlerts: [alert('new'), alert('stored')] }); });
    expect(shown('alerts')).toBe('new, stored');
    expect(shown('toasts')).toBe('new');
  });

  it('lets the page arrive first: the code and the words of the alerts come after it', async () => {
    const page = later<void>();
    void screenWaitsFor(page.promise);
    onTestFinished(() => page.finish(undefined));
    const evaluate = vi.spyOn(alertService, 'evaluateSmartAlerts').mockResolvedValue({ newAlerts: [], allAlerts: [alert('stored')] });
    render(<DataProvider><Page /></DataProvider>);
    await waitFor(() => expect(shown('loading')).toBe('false'));
    await settle();
    expect(shown('alerts')).toBe('reading');
    expect(evaluate).not.toHaveBeenCalled();
    expect(words.loadTexts).not.toHaveBeenCalled();
    page.finish(undefined);
    await waitFor(() => expect(evaluate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(shown('alerts')).toBe('stored'));
  });

  it('shows the alerts already there as soon as the page has arrived: only the new ones wait for the cards that it asks for in turn', async () => {
    const page = later<void>();
    const card = later<void>();
    void screenWaitsFor(page.promise);
    onTestFinished(() => { page.finish(undefined); card.finish(undefined); });
    const evaluate = vi.spyOn(alertService, 'evaluateSmartAlerts').mockResolvedValue(null);
    render(<DataProvider><Page /></DataProvider>);
    await waitFor(() => expect(shown('loading')).toBe('false'));
    void screenWaitsFor(card.promise);
    page.finish(undefined);
    await settle();
    expect(shown('alerts')).toBe('stored');
    expect(evaluate).not.toHaveBeenCalled();

    card.finish(undefined);
    await waitFor(() => expect(evaluate).toHaveBeenCalledTimes(1));
  });

  it('waits for the words of an alert before it shows it, and shows it without them when they cannot be downloaded', async () => {
    const taxWords = later<void>();
    words.loadTexts.mockImplementation(groups => (groups.includes('tax') ? taxWords.promise : Promise.resolve()));
    vi.spyOn(alertService, 'evaluateSmartAlerts').mockResolvedValue({ newAlerts: [], allAlerts: [alert('stored', { titleKey: 'tax:reminders.items.familyChange.title' })] });
    render(<DataProvider><Page /></DataProvider>);
    await waitFor(() => expect(shown('loading')).toBe('false'));
    await settle();
    expect(shown('alerts')).toBe('reading');
    await act(async () => { taxWords.finish(Promise.reject(new Error('offline')) as never); });
    await waitFor(() => expect(shown('alerts')).toBe('stored'));
  });

  it('keeps what the user did while the words of an older list were on their way', async () => {
    vi.spyOn(alertService, 'evaluateSmartAlerts').mockResolvedValue(null);
    render(<DataProvider><Page /></DataProvider>);
    await waitFor(() => expect(shown('alerts')).toBe('stored'));
    const slow = later<void>();
    words.loadTexts.mockImplementationOnce(() => slow.promise);
    act(() => { window.dispatchEvent(new CustomEvent('glassfolio:alerts-changed', { detail: { created: [] } })); });
    await settle();
    act(() => { screen.getByText('read').click(); });
    await waitFor(() => expect(shown('alerts')).toBe('stored read'));
    await act(async () => { slow.finish(undefined); });
    expect(shown('alerts')).toBe('stored read');
  });

  it('shows nothing of an account that was closed meanwhile', async () => {
    const evaluate = vi.spyOn(alertService, 'evaluateSmartAlerts').mockResolvedValue({ newAlerts: [alert('new')], allAlerts: [alert('new')] });
    const slow = later<void>();
    words.loadTexts.mockImplementation(() => slow.promise);
    const view = render(<DataProvider><Page /></DataProvider>);
    await waitFor(() => expect(evaluate).toHaveBeenCalled());
    const [{ stillWanted }] = evaluate.mock.calls[0];
    expect(stillWanted?.()).toBe(true);

    account.user = null;
    view.rerender(<DataProvider><Page /></DataProvider>);
    await settle();
    expect(stillWanted?.()).toBe(false);
    await act(async () => { slow.finish(undefined); });
    expect(shown('alerts')).toBe('reading');
    expect(shown('toasts')).toBe('');
  });

  it('says that there is none when the alerts cannot be read, instead of waiting for ever', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(alertService, 'getAlerts').mockRejectedValue(new Error('unreadable'));
    vi.spyOn(alertService, 'evaluateSmartAlerts').mockResolvedValue(null);
    render(<DataProvider><Page /></DataProvider>);
    await waitFor(() => expect(shown('alerts')).toBe(''));
  });
});
