/**
 * Automatic sync (TGLA-221): one import surface for the UI and the AI tools. Importing it registers
 * the built-in sources, so the registry is never read empty.
 */
import { sourceRegistry } from './sourceRegistry';
import { bitcoinWalletSource } from './sources/bitcoinWallet';
import { evmWalletSource } from './sources/evmWallet';
import { solanaWalletSource } from './sources/solanaWallet';
import { thorchainWalletSource } from './sources/thorchainWallet';
import { snaptradeSource } from './sources/snaptrade';
import { woobSource } from './sources/woob';

sourceRegistry.register(bitcoinWalletSource);
sourceRegistry.register(evmWalletSource);
sourceRegistry.register(solanaWalletSource);
sourceRegistry.register(thorchainWalletSource);
sourceRegistry.register(snaptradeSource);
sourceRegistry.register(woobSource);

export { sourceRegistry } from './sourceRegistry';
export { connectionService, newConnectionId } from './connectionService';
export { reconnectBank } from './bankLink';
export { changedJournal, isStillReading, journalChanges, syncEngine } from './syncEngine';
export { operationsKind } from './cashHistory';
export { accountCoverage } from './historyCoverage';
export type { AccountCoverage } from './historyCoverage';
export { holdingStatements } from './holdingStatements';
export type { HoldingStatement } from './holdingStatements';
export type { SyncOptions } from './syncEngine';
export { ConnectorError } from './types';
export type { SourceAdapter, AdapterContext } from './types';
export { WALLET_ACCOUNT_ID } from './sources/bitcoinWallet';
export { addWallet, isPastDay, proposedWalletStart, suggestWalletStart, WALLET_CHAINS, WALLET_KINDS, walletChainOf } from './wallets';
export type { AddWalletResult, NewWallet, WalletChain, WalletRefusal } from './wallets';
export { woobClient, WoobError } from './woobClient';
export type { WoobAccount, WoobBankField, WoobBankInfo, WoobLoginResult, WoobModuleSource, WoobStatus } from './woobClient';
export { toExternalAccount } from './sources/woob';
