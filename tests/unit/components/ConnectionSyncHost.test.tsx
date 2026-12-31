/**
 * Automatic syncs of the open tab (TGLA-221, TGLA-359): checked every minute, one at a time, the screens refreshed when
 * something changed in the journal.
 */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncReport } from '../../../src/types/connections';

const refreshData = vi.fn(async () => undefined);
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u' } }) }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ refreshData }) }));
vi.mock('../../../src/services/security/vaultService', () => ({ vaultService: { isUnlocked: () => true, subscribeStatus: () => () => undefined } }));
vi.mock('../../../src/services/security/demoAccount', () => ({ isDemoAccount: () => false }));
vi.mock('../../../src/services/connectors/syncNotifications', () => ({ notifySyncOutcome: vi.fn() }));

const due = { value: true };
const runSync = vi.fn<(id: string) => Promise<SyncReport>>();
const connectorsAsked = vi.fn();
vi.mock('../../../src/services/connectors', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/services/connectors')>(),
  connectionService: { listConnections: async () => { connectorsAsked(); return [{ id: 'conn-1', label: 'Ledger' }]; } },
  syncEngine: { isDue: () => due.value, runSync: (id: string) => runSync(id) },
}));

import { ConnectionSyncHost } from '../../../src/components/connections/ConnectionSyncHost';
import { appStorage } from '../../../src/services/storage/appStorage';
import { CONNECTIONS_STORAGE_KEY } from '../../../src/services/storage/storageKeys';

const report = (fields: Partial<SyncReport['accounts'][number]>): SyncReport =>
  ({ connectionId: 'conn-1', status: 'ok', accounts: [{ externalAccountId: 'wallet', accountId: 'acc', imported: 0, skippedDuplicates: 0, drift: [], ...fields }] } as unknown as SyncReport);
const pass = (ms: number): Promise<void> => act(async () => {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.dynamicImportSettled();
});

beforeEach(() => {
  vi.useFakeTimers();
  due.value = true;
  appStorage.setItem(CONNECTIONS_STORAGE_KEY, JSON.stringify([{ id: 'conn-1', label: 'Ledger' }]));
  connectorsAsked.mockClear();
  refreshData.mockClear();
  runSync.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('automatic syncs', () => {
  it('checks again a minute after the last one ended', async () => {
    runSync.mockImplementation(() => new Promise(resolve => { setTimeout(() => resolve(report({})), 90_000); }));
    const { unmount } = render(<ConnectionSyncHost />);
    await pass(10_000);
    expect(runSync).toHaveBeenCalledTimes(1);
    // Still running a minute later: nothing starts beside it
    await pass(89_000);
    expect(runSync).toHaveBeenCalledTimes(1);
    await pass(61_000);
    expect(runSync).toHaveBeenCalledTimes(2);

    unmount();
    await pass(600_000);
    expect(runSync).toHaveBeenCalledTimes(2);
  });

  it.each([['imported', { imported: 1 }], ['updated', { updated: 1 }], ['removed', { removed: 1 }]])('refreshes the screens when rows were %s', async (_name, fields) => {
    runSync.mockResolvedValue(report(fields));
    render(<ConnectionSyncHost />);
    await pass(10_000);
    expect(refreshData).toHaveBeenCalledTimes(1);
  });

  it('leaves the screens alone when nothing changed', async () => {
    runSync.mockResolvedValue(report({}));
    render(<ConnectionSyncHost />);
    await pass(10_000);
    expect(runSync).toHaveBeenCalledTimes(1);
    expect(refreshData).not.toHaveBeenCalled();
  });

  it.each([['none was ever added', null], ['the last one was removed', '[]']])('leaves the connectors out of the app when %s', async (_case, stored) => {
    if (stored === null) appStorage.removeItem(CONNECTIONS_STORAGE_KEY);
    else appStorage.setItem(CONNECTIONS_STORAGE_KEY, stored);
    render(<ConnectionSyncHost />);
    await pass(10_000);
    expect(connectorsAsked).not.toHaveBeenCalled();
    // Added since: found at the next check
    appStorage.setItem(CONNECTIONS_STORAGE_KEY, JSON.stringify([{ id: 'conn-1', label: 'Ledger' }]));
    runSync.mockResolvedValue(report({}));
    await pass(60_000);
    expect(runSync).toHaveBeenCalledTimes(1);
  });

  it('goes on after a check that failed', async () => {
    runSync.mockRejectedValueOnce(new Error('storage')).mockResolvedValue(report({}));
    render(<ConnectionSyncHost />);
    await pass(10_000);
    await pass(60_000);
    expect(runSync).toHaveBeenCalledTimes(2);
  });
});
