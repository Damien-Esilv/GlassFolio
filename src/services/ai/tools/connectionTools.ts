/**
 * Automatic sync tools (TGLA-221). Credentials never pass through these tools: connecting a keyed
 * source happens in Settings → Connections only. Watch-only wallets take public addresses, so the
 * assistant may add one, with the user's approval.
 */
import { AIToolDefinition } from '../types';
import { accountService } from '../../instituteService';
import {
  accountCoverage,
  addWallet,
  connectionService,
  isPastDay,
  isStillReading,
  journalChanges,
  proposedWalletStart,
  syncEngine,
  WALLET_CHAINS,
  walletChainOf,
  woobClient,
  type WalletChain,
  type WalletRefusal,
} from '../../connectors';
import { isVerifiedWoobBank, woobBankName } from '../../../config/woobBanks';
import { notifySyncOutcome } from '../../connectors/syncNotifications';
import type { ConnectionErrorCode, ConnectionStatus, SourceId } from '../../../types/connections';
import { getDeploymentMode } from '../../../config/deployment';

interface ConnectionSummary {
  id: string;
  label: string;
  source: SourceId;
  mode: 'history' | 'holdings';
  status: ConnectionStatus;
  lastSyncAt: string | null;
  lastError: ConnectionErrorCode | null;
  accounts: string[];
  watchedAddresses: number;
  /** A French bank that also reads the operations: checking and savings accounts (cash flow), securities accounts and PEA (taxes). */
  readsBankOperations: boolean;
  /** First day (YYYY-MM-DD) read, when the user chose one. */
  historyFrom: string | null;
  /** A wallet with a long history, read a part per sync: the next part is still to come. */
  stillReading: boolean;
  /** How far back each account's history goes, and the assets its operations do not explain (TGLA-368). */
  history: Array<{
    account: string;
    operations: number;
    firstDay: string | null;
    lastDay: string | null;
    statementsFrom: string | null;
    statementsTo: string | null;
    assetsWithoutFullHistory: string[];
  }>;
}

export const listConnectionsTool: AIToolDefinition<Record<string, never>, ConnectionSummary[]> = {
  name: 'list_connections',
  description:
    'List the automatic sync sources (SnapTrade, French banks, watch-only wallets…) with their status, last sync time, the GlassFolio accounts they feed and how far back each account\'s history goes: operations recorded, dated statements kept, and the assets the operations do not explain (their cost price, so a taxable gain, may be wrong). A wallet in "holdings" mode only has its balance followed: sync_connection with fullHistory reads its operations. Credentials are never returned.',
  parameters: { type: 'object', properties: {} },
  execute: async () => {
    const [connections, accounts] = await Promise.all([connectionService.listConnections(), accountService.getAccounts()]);
    const names = new Map(accounts.map(account => [account.id, account.name]));
    return connections.map(connection => ({
      id: connection.id,
      label: connection.label,
      source: connection.sourceId,
      mode: connection.mode,
      status: connection.lastStatus,
      lastSyncAt: connection.lastSyncAt ?? null,
      lastError: connection.lastErrorCode ?? null,
      accounts: Object.values(connection.accountMap).map(id => names.get(id) ?? id),
      watchedAddresses: connection.publicParams.addresses?.length ?? 0,
      readsBankOperations: connection.cashHistory === true,
      historyFrom: connection.historyStartDate?.slice(0, 10) || null,
      stillReading: isStillReading(connection.cursor),
      history: [...new Set(Object.values(connection.accountMap))].map(id => {
        const coverage = accountCoverage(id, walletChainOf(connection.sourceId) ? connection : undefined);
        return {
          account: names.get(id) ?? id,
          operations: coverage.operations,
          firstDay: coverage.firstDay ?? null,
          lastDay: coverage.lastDay ?? null,
          statementsFrom: coverage.statementsFrom ?? null,
          statementsTo: coverage.statementsTo ?? null,
          assetsWithoutFullHistory: coverage.gaps,
        };
      }),
    }));
  },
};

interface SyncSummary {
  success: boolean;
  status: ConnectionStatus;
  imported: number;
  skippedDuplicates: number;
  assetsWithDifferences: string[];
  /**
   * Bank operations of the last 45 days the bank changed or cancelled, and those it announces as coming. Warnings: history_failed (not
   * given this time), market_history_unavailable (never given for a securities account), trades_without_quantity (left out)…
   */
  bankOperations?: { updated: number; cancelled: number; upcoming: number; warnings: string[] };
  /** Wallet: history_failed (a blockchain could not be read this time), history_truncated (more to read, or too long). */
  warnings?: string[];
  /** Wallet with a long history: the next part comes at the next sync. */
  stillReading?: boolean;
  message: string;
}

const refusedSync = (message: string): SyncSummary =>
  ({ success: false, status: 'error', imported: 0, skippedDuplicates: 0, assetsWithDifferences: [], message });

export const syncConnectionTool: AIToolDefinition<{ connectionId: string; fullHistory?: boolean; startDate?: string }, SyncSummary> = {
  name: 'sync_connection',
  description:
    'Sync one source now: new activities or holdings are recorded in its accounts (a re-sync never duplicates; the batch can be rolled back from the import history). For a watch-only wallet, fullHistory reads its operations again from the first one, or from startDate, and from now on if only its balance was followed; a long history is read a part per sync (stillReading). A French bank is never asked for a two-factor code here: if it wants one, the result is reauth_required and the user reconnects it in Settings → Connections; its warnings say which operations it did not give (market_history_unavailable: import the file exported from the bank; trades_without_quantity: trades left out, to be entered by hand). Requires explicit human confirmation. Use list_connections to find the id.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      connectionId: { type: 'string', description: 'Connection id from list_connections' },
      fullHistory: { type: 'boolean', description: 'Watch-only wallet: read its operations again from the start (default false)' },
      startDate: { type: 'string', description: 'With fullHistory: first day to read, YYYY-MM-DD. Without it, the day already chosen, or the one after the last operation an import gave to the account' },
    },
    required: ['connectionId'],
  },
  execute: async ({ connectionId, fullHistory = false, startDate }) => {
    const connection = await connectionService.getConnection(connectionId);
    if (!connection) return refusedSync('Connection not found.');
    if (fullHistory) {
      if (!walletChainOf(connection.sourceId)) return refusedSync('Only a watch-only wallet can be read from the start.');
      if (startDate && !isPastDay(startDate)) return refusedSync('startDate must be a past day, YYYY-MM-DD.');
      await connectionService.updateConnection(connectionId, { mode: 'history', historyStartDate: startDate ?? proposedWalletStart(connection) });
    }
    const report = await syncEngine.runSync(connectionId, fullHistory ? { deepHistory: true } : {});
    notifySyncOutcome(connection, report);
    const imported = report.accounts.reduce((total, account) => total + account.imported, 0);
    const warnings = [...new Set(report.accounts.flatMap(account => account.historyWarnings ?? []))];
    const isWallet = walletChainOf(connection.sourceId) !== undefined;
    return {
      success: report.status === 'ok',
      status: report.status,
      imported,
      skippedDuplicates: report.accounts.reduce((total, account) => total + account.skippedDuplicates, 0),
      assetsWithDifferences: report.accounts.flatMap(account => account.drift.map(item => item.asset)),
      ...(connection.cashHistory === true && report.accounts.length > 0 ? {
        bankOperations: {
          updated: report.accounts.reduce((total, account) => total + (account.updated ?? 0), 0),
          cancelled: report.accounts.reduce((total, account) => total + (account.removed ?? 0), 0),
          upcoming: report.accounts.reduce((total, account) => total + (account.upcoming ?? 0), 0),
          warnings,
        },
      } : {}),
      ...(isWallet && warnings.length > 0 ? { warnings } : {}),
      ...(isWallet && isStillReading((await connectionService.getConnection(connectionId))?.cursor) ? { stillReading: true } : {}),
      message: report.status === 'ok'
        ? `Sync complete: ${isWallet ? journalChanges(report) : imported} change(s) recorded.`
        : `Sync did not complete (${report.errorCode ?? report.status}).`,
    };
  },
};

const REFUSED_WALLETS: Record<WalletRefusal, string> = {
  unknown_chain: 'Unknown network.',
  label: 'A name is required.',
  addresses: 'At least one valid address of this network is required, and only addresses of this network.',
  too_many: 'Too many addresses for one wallet: split them between several.',
  already_followed: 'Another wallet already follows one of these addresses.',
  account_missing: 'Account not found.',
  start_date: 'startDate must be a past day, YYYY-MM-DD.',
};

export const addWatchOnlyWalletTool: AIToolDefinition<
  { label: string; addresses: string; chain?: WalletChain; accountId?: string; readHistory?: boolean; startDate?: string },
  { success: boolean; connectionId: string | null; message: string }
> = {
  name: 'add_watch_only_wallet',
  description:
    'Track a wallet from its public addresses (read-only: an address can never move funds): Bitcoin (addresses or xpub/ypub/zpub), Ethereum & EVM chains (0x addresses; ETH, AVAX, POL and main tokens on Ethereum, Arbitrum, Avalanche, Base, Optimism, Polygon), Solana or THORChain (thor1 addresses). Creates a crypto account named after the wallet unless accountId is given, then reads its balances and its operations (deposits, withdrawals, exchanges, staking, network fees) for cost prices and taxes. Requires explicit human confirmation.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      label: { type: 'string', description: 'Wallet name, e.g. "Ledger cold wallet"' },
      addresses: { type: 'string', description: 'Public addresses (or Bitcoin extended public keys), separated by commas or spaces' },
      chain: { type: 'string', description: 'Network of the addresses (default bitcoin)', enum: [...WALLET_CHAINS] },
      accountId: { type: 'string', description: 'Existing crypto account to record it in (optional)' },
      readHistory: { type: 'boolean', description: 'Read its operations too (default true); false only follows its balance' },
      startDate: { type: 'string', description: 'First day to read, YYYY-MM-DD (default: its first operation). For an account that already has operations on these coins, from a file for example, the day after the last one, so nothing counts twice' },
    },
    required: ['label', 'addresses'],
  },
  execute: async ({ label, addresses, chain = 'bitcoin', accountId, readHistory, startDate }, context) => {
    const added = await addWallet({ chain, label, addresses, accountId, currency: context?.currency || 'EUR', history: readHistory, startDate });
    if (added.success === false) {
      return {
        success: false,
        connectionId: null,
        message: added.wallet ? `The wallet "${added.wallet}" already follows one of these addresses.` : REFUSED_WALLETS[added.error],
      };
    }
    const { connection } = added;
    const report = await syncEngine.runSync(connection.id);
    notifySyncOutcome(connection, report);
    return {
      success: report.status === 'ok',
      connectionId: connection.id,
      message: report.status === 'ok'
        ? `Wallet "${connection.label}" added and synced: ${journalChanges(report)} change(s) recorded.`
        : `Wallet "${connection.label}" added; its first sync did not complete (${report.errorCode ?? report.status}).`,
    };
  },
};

interface BankSyncStatus {
  available: boolean;
  reason: 'ok' | 'online_app' | 'module_missing';
  supportedBanks: Array<{ module: string; name: string; verified: boolean; positions: boolean; operations: boolean }>;
  /** Bank modules in use: verified by GlassFolio, or Woob's latest (a choice only the user makes, in the settings). */
  modules: { active: 'verified' | 'latest'; commit: string | null };
  connectedBanks: Array<{ connectionId: string; bank: string; status: ConnectionStatus; lastSyncAt: string | null; needsReconnect: boolean; readsOperations: boolean }>;
}

export const getBankSyncStatusTool: AIToolDefinition<Record<string, never>, BankSyncStatus> = {
  name: 'get_bank_sync_status',
  description:
    'French banks (BoursoBank, Fortuneo, Crédit Agricole… every bank Woob supports) read on the user\'s computer by Woob: whether this GlassFolio can reach banks (desktop app or self-hosted only, never the online app), which banks are supported (positions, operations of cash, PEA and securities accounts), and which linked banks need the user to reconnect. Read-only; bank credentials and two-factor codes are only entered by the user in Settings → Connections.',
  parameters: { type: 'object', properties: {} },
  execute: async () => {
    const [status, connections] = await Promise.all([woobClient.status(), connectionService.listConnections()]);
    const online = getDeploymentMode() !== 'local';
    return {
      available: status.available,
      reason: status.available ? 'ok' : online ? 'online_app' : 'module_missing',
      modules: status.modules?.active === 'latest'
        ? { active: 'latest', commit: status.modules.commit ?? null }
        : { active: 'verified', commit: status.commit ?? null },
      // Every bank module of the Woob version shipped that loads on this machine (TGLA-240)
      supportedBanks: (status.banks ?? []).map(bank => ({
        module: bank.module, name: woobBankName(bank), verified: isVerifiedWoobBank(bank.module), positions: bank.positions, operations: bank.history === true,
      })),
      connectedBanks: connections
        .filter(connection => connection.sourceId === 'woob')
        .map(connection => ({
          connectionId: connection.id,
          bank: (() => {
            const bank = status.banks?.find(item => item.module === connection.publicParams.module);
            return bank ? woobBankName(bank) : connection.label;
          })(),
          status: connection.lastStatus,
          lastSyncAt: connection.lastSyncAt ?? null,
          needsReconnect: connection.lastStatus === 'reauth_required' || connection.lastStatus === 'auth_failed',
          readsOperations: connection.cashHistory === true,
        })),
    };
  },
};

