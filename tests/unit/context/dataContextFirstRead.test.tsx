/**
 * First read after an update of the app (TGLA-375): goals and achievements read the stored positions on their own, so the
 * ones an earlier version worked out are put right before anything else is read.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';

vi.mock('../../../src/context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u', email: 'first.read@example.test', preferences: { currency: 'EUR' } }, updateProfile: vi.fn(async () => undefined) }),
}));

import { DataProvider } from '../../../src/context/DataContext';
import { achievementService } from '../../../src/services/achievementService';
import { goalService } from '../../../src/services/goalService';
import { portfolioService } from '../../../src/services/portfolioService';

afterEach(() => vi.restoreAllMocks());

describe('first read of the data', () => {
  it('waits for the positions to be up to date', async () => {
    let ready: () => void = () => undefined;
    const refresh = vi.spyOn(portfolioService, 'refreshOutdatedPositions').mockImplementation(() => new Promise<void>(resolve => { ready = resolve; }));
    const goals = vi.spyOn(goalService, 'getGoals').mockResolvedValue([]);
    const achievements = vi.spyOn(achievementService, 'getAchievements');
    vi.spyOn(portfolioService, 'getPositions').mockResolvedValue([]);

    render(<DataProvider><span /></DataProvider>);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(goals).not.toHaveBeenCalled();
    expect(achievements).not.toHaveBeenCalled();

    ready();
    await waitFor(() => expect(goals).toHaveBeenCalled());
  });

  it('still reads the rest when the positions cannot be worked out again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(portfolioService, 'refreshOutdatedPositions').mockRejectedValue(new Error('unreadable'));
    vi.spyOn(portfolioService, 'getPositions').mockResolvedValue([]);
    const goals = vi.spyOn(goalService, 'getGoals').mockResolvedValue([]);
    render(<DataProvider><span /></DataProvider>);
    await waitFor(() => expect(goals).toHaveBeenCalled());
  });
});
