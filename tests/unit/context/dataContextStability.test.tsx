/** Who shows the data is drawn again when the data changes, and only then (TGLA-448). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { Alert, FinancialGoal, Position, UnifiedTransaction } from '../../../src/types';
import type { Liability } from '../../../src/types/liabilities';

interface TestUser { id: string; email: string; xp?: number; preferences: { currency: string; theme?: string } }
const account = vi.hoisted(() => ({ user: null as TestUser | null, saved: [] as unknown[] }));
// The real provider can give other functions, and another copy of the profile, each time it is drawn
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: account.user && { ...account.user }, updateProfile: async (change: unknown) => { account.saved.push(change); } }) }));

import { useAlerts } from '../../../src/context/AlertsContext';
import { DataProvider, useData } from '../../../src/context/DataContext';
import { achievementService } from '../../../src/services/achievementService';
import { alertService } from '../../../src/services/alertService';
import { db } from '../../../src/services/db';
import { gamificationService } from '../../../src/services/gamificationService';
import { goalService } from '../../../src/services/goalService';
import { portfolioService } from '../../../src/services/portfolioService';
import { appStorage } from '../../../src/services/storage/appStorage';

type Data = ReturnType<typeof useData>;
let seen: Data[] = [];
let alertsDrawn = 0;
const Figures = React.memo(function Figures() {
  seen.push(useData());
  return null;
});
const Bell = React.memo(function Bell() {
  const { alerts, unreadAlertsCount, markAlertAsRead } = useAlerts();
  alertsDrawn++;
  return <button onClick={() => void markAlertAsRead('new')}>{`${alerts.map(({ id }) => id).join(', ')}: ${unreadAlertsCount}`}</button>;
});
const data = (): Data => seen[seen.length - 1];
const App = (): React.ReactElement => <DataProvider><Figures /><Bell /></DataProvider>;
const functionsOf = (value: Data): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([, member]) => typeof member === 'function'));

const alert = (id: string): Alert => ({ id, type: 'info', title: id, message: id, date: '2026-05-10T09:00:00.000Z', read: false, dedupKey: id });
const purchase = (id: string): UnifiedTransaction => ({
  id, ownerId: 'u', accountId: 'a', instrumentId: '', assetSymbol: 'ACME', batchId: 'b', rowHash: id, type: 'BUY', rawType: 'BUY', label: 'ACME', rawLabel: 'ACME',
  sourceOrigin: 'FILE', sourceMode: 'history', isFiscal: true, isSynthetic: false, version: 1, transactionDate: '2026-02-01T00:00:00Z',
  createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', quantity: '1', priceUnit: '100', amountPrimary: '-100', metadata: {},
});
const position = (quantity = 1): Position => ({ id: 'p', symbol: 'ACME', instrument: 'ACME', type: 'Stock', quantity, avgCost: 100, lastPrice: 110, marketValue: 110, currency: 'EUR' } as Position);
const goal = (): FinancialGoal => ({ id: 'g', name: 'House', targetAmount: 1000, currentAmount: 10, deadline: '2030-01-01' } as unknown as FinancialGoal);

/** The next read of the positions waits for its answer */
const nextRead = (): { answer: (positions: Position[]) => void } => {
  let answer: (positions: Position[]) => void = () => undefined;
  vi.mocked(portfolioService.getPositions).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  return { answer: positions => answer(positions) };
};
/** The next read of the badges finds one more, worth 50 points */
const nextBadge = (): void => {
  vi.mocked(achievementService.getAchievements).mockResolvedValueOnce({
    achievements: [], xpGained: 50, unlockedEvents: [{ achievementId: 'ac1', title: 'First', level: 1, xpReward: 50, badgeKey: 'b', iconType: 'star', color: 'blue' }],
  });
};

const opened = async (): Promise<ReturnType<typeof render>> => {
  const view = render(<App />);
  await waitFor(() => expect(data().isLoading).toBe(false));
  await waitFor(() => expect(alertService.evaluateSmartAlerts).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole('button').textContent).toBe('stored: 1'));
  return view;
};

beforeEach(() => {
  seen = [];
  alertsDrawn = 0;
  account.saved = [];
  account.user = { id: 'u', email: 'stable@example.test', preferences: { currency: 'EUR' } };
  db.saveAlerts([alert('stored')]);
  db.saveUnifiedTransactions([purchase('one')]);
  db.saveGoals([goal()]);
  vi.spyOn(portfolioService, 'getPositions').mockImplementation(async () => [position()]);
  vi.spyOn(alertService, 'evaluateSmartAlerts').mockResolvedValue(null);
  // The badges of these operations were won before
  vi.spyOn(achievementService, 'getAchievements').mockResolvedValue({ achievements: [], xpGained: 0, unlockedEvents: [] });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('who shows the data', () => {
  it('is not drawn again when an alert arrives, is read or disappears', async () => {
    await opened();
    const before = seen.length;
    db.saveAlerts([alert('new'), alert('stored')]);
    act(() => { window.dispatchEvent(new CustomEvent('glassfolio:alerts-changed', { detail: { created: [alert('new')] } })); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toBe('new, stored: 2'));
    act(() => { screen.getByRole('button').click(); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toBe('new, stored: 1'));
    expect(seen).toHaveLength(before);
  });

  it('is not drawn again by a refresh that brings the same data', async () => {
    await opened();
    const [before, alertsBefore] = [seen.length, alertsDrawn];
    await act(() => data().refreshData());
    expect(seen).toHaveLength(before);
    expect(alertsDrawn).toBe(alertsBefore);

    db.saveUnifiedTransactions([purchase('one'), purchase('two')]);
    const { positions } = data();
    await act(() => data().refreshData());
    expect(seen).toHaveLength(before + 1);
    expect(data().transactions).toHaveLength(2);
    expect(data().positions).toBe(positions);
  });

  it('is drawn again when a currency moved, even if no price did: pages convert the positions with the last rates', async () => {
    const dollarIs = (rate: number): void => appStorage.setItem('gf_fx_rates_cache', JSON.stringify({ fetchedAt: new Date().toISOString(), data: { USD_EUR: rate } }));
    vi.mocked(portfolioService.getPositions).mockImplementation(async () => [{ ...position(), currency: 'USD' }]);
    dollarIs(0.9);
    await opened();
    const { positions } = data();
    await act(() => data().refreshData());
    expect(data().positions).toBe(positions);

    dollarIs(0.8);
    await act(() => data().refreshData());
    expect(data().positions).not.toBe(positions);
    expect(data().positions).toEqual(positions);
  });

  it('keeps the same functions when the profile changes', async () => {
    const view = await opened();
    const [before, functions] = [seen.length, functionsOf(data())];
    account.user = { ...account.user!, preferences: { currency: 'EUR', theme: 'midnight' } };
    view.rerender(<App />);
    expect(seen).toHaveLength(before);
    await act(() => data().togglePinBadge('ac7'));
    expect(seen).toHaveLength(before + 1);
    expect(functionsOf(data())).toEqual(functions);
  });

  it('is told that nothing was read yet, never that the data is being read again', async () => {
    const view = await opened();
    const reading = nextRead();
    act(() => { void data().refreshData(); });
    await waitFor(() => expect(portfolioService.getPositions).toHaveBeenCalledTimes(2));
    expect(data().isLoading).toBe(false);
    await act(async () => { reading.answer([position()]); });

    account.user = { id: 'other', email: 'other@example.test', preferences: { currency: 'EUR' } };
    view.rerender(<App />);
    expect(data().isLoading).toBe(true);
    await waitFor(() => expect(data().isLoading).toBe(false));
  });

  it('does not work its own figures out twice at the opening: what is stored is the same once it is all read', async () => {
    await opened();

    expect(new Set(seen.map(({ revision }) => revision)).size).toBe(1);
  });

  it('works them out once more when the opening itself changed something that is stored', async () => {
    vi.spyOn(portfolioService, 'refreshOutdatedPositions').mockImplementation(async () => { db.savePositions([position(2)]); });
    await opened();

    expect(new Set(seen.map(({ revision }) => revision)).size).toBe(2);
  });

  it('works its own figures out again when something else that is stored changed, not when the app noted something', async () => {
    await opened();
    const { revision, transactions, positions } = data();
    const before = seen.length;
    db.saveAlerts([]);
    db.saveQuests([]);
    await act(() => data().refreshData());
    expect(data().revision).toBe(revision);
    expect(seen).toHaveLength(before);

    db.saveLiabilities([{ id: 'loan', name: 'House' } as unknown as Liability]);
    await act(() => data().refreshData());
    expect(data().revision).not.toBe(revision);
    expect(data().transactions).toBe(transactions);
    expect(data().positions).toBe(positions);
  });

  it('gives the points of a badge to the profile as it is now, once', async () => {
    const view = await opened();
    account.saved = [];
    const reading = nextRead();
    nextBadge();
    let refresh: Promise<void> = Promise.resolve();
    act(() => { refresh = data().refreshData(); });
    await waitFor(() => expect(achievementService.getAchievements).toHaveBeenCalledTimes(2));
    account.user = { ...account.user!, xp: 100 };
    view.rerender(<App />);
    await act(async () => { reading.answer([position()]); await refresh; });
    expect(account.saved).toEqual([{ xp: 150, level: 2 }]);
  });

  it('gives nobody else the points of an account that was closed meanwhile', async () => {
    const view = await opened();
    account.saved = [];
    const points = db.getXpEvents().length;
    const reading = nextRead();
    nextBadge();
    let refresh: Promise<void> = Promise.resolve();
    act(() => { refresh = data().refreshData(); });
    await waitFor(() => expect(achievementService.getAchievements).toHaveBeenCalledTimes(2));
    account.user = { id: 'other', email: 'other@example.test', preferences: { currency: 'EUR' } };
    view.rerender(<App />);
    await waitFor(() => expect(data().isLoading).toBe(false));
    await act(async () => { reading.answer([position()]); await refresh; });
    expect(account.saved).toEqual([]);
    expect(db.getXpEvents()).toHaveLength(points);
  });

  it('gets the first answer when the data is read twice at once, and never an older one after a newer one', async () => {
    await opened();
    const quantity = (): number => data().positions[0].quantity;
    const [first, second, third, fourth] = [nextRead(), nextRead(), nextRead(), nextRead()];
    const reads: Promise<void>[] = [];
    act(() => { reads.push(data().refreshData(), data().refreshData()); });
    await waitFor(() => expect(portfolioService.getPositions).toHaveBeenCalledTimes(3));
    await act(async () => { first.answer([position(2)]); await reads[0]; });
    expect(quantity()).toBe(2);
    await act(async () => { second.answer([position(3)]); await reads[1]; });
    expect(quantity()).toBe(3);

    act(() => { reads.push(data().refreshData(), data().refreshData()); });
    await waitFor(() => expect(portfolioService.getPositions).toHaveBeenCalledTimes(5));
    await act(async () => { fourth.answer([position(5)]); await reads[3]; });
    expect(quantity()).toBe(5);
    await act(async () => { third.answer([position(4)]); await reads[2]; });
    expect(quantity()).toBe(5);
  });

  it('reads nothing more for an account closed while its positions were brought up to date', async () => {
    const view = await opened();
    let bringUpToDate: () => void = () => undefined;
    vi.spyOn(portfolioService, 'refreshOutdatedPositions').mockImplementationOnce(() => new Promise<void>(resolve => { bringUpToDate = resolve; }));
    let refresh: Promise<void> = Promise.resolve();
    act(() => { refresh = data().refreshData(); });
    account.user = null;
    view.rerender(<App />);
    await act(async () => { bringUpToDate(); await refresh; });
    expect(achievementService.getAchievements).toHaveBeenCalledTimes(1);
  });

  it('never gets the data of an account that was closed while it was being read', async () => {
    const view = await opened();
    const reading = nextRead();
    let refresh: Promise<void> = Promise.resolve();
    act(() => { refresh = data().refreshData(); });
    await waitFor(() => expect(portfolioService.getPositions).toHaveBeenCalledTimes(2));

    account.user = null;
    view.rerender(<App />);
    await waitFor(() => expect(data().positions).toEqual([]));
    await act(async () => { reading.answer([position()]); await refresh; });
    expect(data()).toMatchObject({ positions: [], transactions: [], goals: [], isLoading: false });
  });
});

describe('when the data is read again (TGLA-449)', () => {
  const reads = (): number => vi.mocked(portfolioService.getPositions).mock.calls.length;

  it('is for the first visit of the dashboard in the month, which counts, then once a minute at most', async () => {
    await opened();
    expect(reads()).toBe(1);
    await act(() => data().visitDashboard());
    expect(reads()).toBe(2);
    expect(data().quests.find(({ id }) => id === 'quest_monthly_review')).toMatchObject({ completed: true });

    await act(() => data().visitDashboard());
    expect(reads()).toBe(2);
    const later = Date.now() + 61_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await act(() => data().visitDashboard());
    expect(reads()).toBe(3);
    await act(() => data().visitDashboard());
    expect(reads()).toBe(3);
  });

  it('is not prevented by a visit that could not be written down', async () => {
    await opened();
    vi.spyOn(gamificationService, 'recordDashboardVisit').mockRejectedValue(new Error('locked'));
    const later = Date.now() + 61_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await act(() => data().visitDashboard());
    expect(reads()).toBe(2);
  });

  it('is for another currency too: the goals are converted', async () => {
    vi.spyOn(goalService, 'getGoals');
    const view = await opened();
    account.user = { ...account.user!, preferences: { currency: 'USD' } };
    view.rerender(<App />);
    await waitFor(() => expect(goalService.getGoals).toHaveBeenLastCalledWith('USD'));
  });
});
