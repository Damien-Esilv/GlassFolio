/**
 * Alerts of the automatic syncs (TGLA-221, TGLA-359): one per connection, never unread again for the same news.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { vaultService } from '../../../../src/services/security/vaultService';
import { notifySyncOutcome } from '../../../../src/services/connectors/syncNotifications';
import type { ConnectionStatus, SyncReport } from '../../../../src/types/connections';

const connection = { id: 'conn-1', label: 'Ledger' };
const report = (gaps: number, status: ConnectionStatus = 'ok', day = '01'): SyncReport => ({
  connectionId: 'conn-1', sourceId: 'wallet_evm', startedAt: `2026-05-${day}T00:00:00.000Z`, finishedAt: `2026-05-${day}T00:00:10.000Z`, status,
  accounts: [{
    externalAccountId: 'wallet', accountId: 'acc', imported: 0, skippedDuplicates: 0,
    drift: Array.from({ length: gaps }, (_, index) => ({ asset: `COIN${index}`, providerQuantity: '1', journalQuantity: '0' })),
  }],
} as SyncReport);
const alerts = () => db.getAlerts().filter(alert => alert.dedupKey?.startsWith('sync:conn-1:'));
const markRead = (): void => db.saveAlerts(db.getAlerts().map(alert => ({ ...alert, read: true })));

beforeEach(async () => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('alerts@example.test', 'Alerts-Test-Key-2026!#xx', 'Alerts');
});

describe('alert of an automatic sync', () => {
  it('stays read while the same gaps are found', () => {
    notifySyncOutcome(connection, report(2));
    const [first] = alerts();
    expect(first).toMatchObject({ message: 'drift', read: false, params: { count: 2 } });
    markRead();

    notifySyncOutcome(connection, report(2, 'ok', '02'));
    expect(alerts()).toEqual([{ ...first, read: true }]);
  });

  it('is new again when the gaps change, and goes away with them', () => {
    notifySyncOutcome(connection, report(2));
    markRead();
    notifySyncOutcome(connection, report(3, 'ok', '02'));
    expect(alerts()).toMatchObject([{ read: false, params: { count: 3 } }]);
    notifySyncOutcome(connection, report(0, 'ok', '03'));
    expect(alerts()).toEqual([]);
  });

  it('says nothing of the gaps of a history that is not read to its end yet', () => {
    const reading = report(2);
    reading.accounts[0].historyWarnings = ['history_truncated'];
    notifySyncOutcome(connection, reading);
    expect(alerts()).toEqual([]);
  });

  it('reports a failure each time: it still needs attention', () => {
    notifySyncOutcome(connection, report(0, 'error'));
    markRead();
    notifySyncOutcome(connection, report(0, 'error', '02'));
    expect(alerts()).toMatchObject([{ message: 'error', read: false }]);
  });
});
