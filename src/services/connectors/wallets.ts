/**
 * Watch-only wallets (Epic E55 — TGLA-359): the blockchains offered, how their addresses are checked, and the one way to
 * add a wallet, shared by the settings and by the AI tool.
 */
import type { SafeConnection, SourceId } from '../../types/connections';
import { db } from '../db';
import { accountService, instituteService } from '../instituteService';
import { chainOf } from '../portfolio/ownTransfers';
import { connectionService } from './connectionService';
import { sourceRegistry } from './sourceRegistry';
import { isBitcoinWalletEntry, MAX_BITCOIN_ENTRIES, WALLET_ACCOUNT_ID } from './sources/bitcoinWallet';
import { isEvmAddress, MAX_EVM_ADDRESSES } from './sources/evmWallet';
import { isSolanaAddress, MAX_SOLANA_ADDRESSES } from './sources/solanaWallet';
import { isThorchainAddress, MAX_THORCHAIN_ADDRESSES } from './sources/thorchainWallet';

export type WalletChain = 'bitcoin' | 'evm' | 'solana' | 'thorchain';

interface WalletKind {
    sourceId: SourceId;
    isValid: (entry: string) => boolean;
    /** Most addresses one wallet can have */
    maxEntries: number;
}

export const WALLET_KINDS: Readonly<Record<WalletChain, WalletKind>> = {
    bitcoin: { sourceId: 'wallet_btc', isValid: isBitcoinWalletEntry, maxEntries: MAX_BITCOIN_ENTRIES },
    evm: { sourceId: 'wallet_evm', isValid: isEvmAddress, maxEntries: MAX_EVM_ADDRESSES },
    solana: { sourceId: 'wallet_sol', isValid: isSolanaAddress, maxEntries: MAX_SOLANA_ADDRESSES },
    thorchain: { sourceId: 'wallet_thor', isValid: isThorchainAddress, maxEntries: MAX_THORCHAIN_ADDRESSES },
};
export const WALLET_CHAINS = Object.keys(WALLET_KINDS) as WalletChain[];

/** The blockchain of a wallet; undefined for a broker or a bank. */
export const walletChainOf = (sourceId: SourceId): WalletChain | undefined => WALLET_CHAINS.find(chain => WALLET_KINDS[chain].sourceId === sourceId);

export interface NewWallet {
    chain: WalletChain;
    label: string;
    /** As pasted: separated by spaces, commas or new lines */
    addresses: string;
    /** Account to record it in; without it, a new one gets the name of the wallet */
    accountId?: string;
    /** Currency of a new account */
    currency: string;
    /** Read its operations too (the default), or only follow its balance */
    history?: boolean;
    /** First day (YYYY-MM-DD) to read; without it, from the first operation */
    startDate?: string;
}

export type WalletRefusal = 'unknown_chain' | 'label' | 'addresses' | 'too_many' | 'already_followed' | 'account_missing' | 'start_date';

export type AddWalletResult =
    | { success: true; connection: SafeConnection }
    /** `wallet`: the name of the one that already follows an address */
    | { success: false; error: WalletRefusal; wallet?: string };

/** Whether a text is a day (YYYY-MM-DD) that has already begun. */
export const isPastDay = (day: string): boolean => {
    const time = Date.parse(`${day}T00:00:00.000Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && time <= Date.now() && new Date(time).toISOString().slice(0, 10) === day;
};

/** The same address, whatever its case. */
const addressKey = (address: string): string => address.trim().toLowerCase();

/** Adds a wallet, with its account when it has none yet. Nothing is created unless everything holds. */
export async function addWallet({ chain, label, addresses, accountId, currency, history = true, startDate }: NewWallet): Promise<AddWalletResult> {
    const kind = Object.hasOwn(WALLET_KINDS, chain) ? WALLET_KINDS[chain] : undefined;
    if (!kind) return { success: false, error: 'unknown_chain' };
    const name = label.trim();
    if (!name) return { success: false, error: 'label' };
    const entries = [...new Set(addresses.split(/[\s,;]+/).filter(Boolean))];
    if (entries.length === 0 || !entries.every(kind.isValid)) return { success: false, error: 'addresses' };
    if (entries.length > kind.maxEntries) return { success: false, error: 'too_many' };
    if (history && startDate && !isPastDay(startDate)) return { success: false, error: 'start_date' };
    const asked = new Set(entries.map(addressKey));
    const holder = (await connectionService.listConnections())
        .find(connection => connection.sourceId === kind.sourceId && connection.publicParams.addresses?.some(address => asked.has(addressKey(address))));
    if (holder) return { success: false, error: 'already_followed', wallet: holder.label };
    if (accountId && !(await accountService.getAccountById(accountId))) return { success: false, error: 'account_missing' };

    const target = accountId ?? (await accountService.createAccount({
        instituteId: (await instituteService.createInstitute({ name, type: 'wallet' })).id,
        name,
        type: 'crypto_spot',
        defaultCurrency: currency,
    })).id;
    const connection = await connectionService.createConnection({
        sourceId: kind.sourceId,
        label: name,
        publicParams: { addresses: entries },
        accountMap: { [WALLET_ACCOUNT_ID]: target },
        mode: history ? 'history' : 'holdings',
        ...(history && startDate ? { historyStartDate: startDate } : {}),
    });
    return { success: true, connection };
}

/**
 * First day to read a wallet from, for an account that already has operations on its coins, from a file or typed by hand:
 * the day after the last one, so nothing counts twice. '' to read it whole. What another wallet read is told apart by
 * its transactions, and a reconciled balance is not an operation.
 */
export function suggestWalletStart(chain: WalletChain, accountId: string): string {
    const adapter = sourceRegistry.get(WALLET_KINDS[chain].sourceId);
    const symbols = new Map(db.getInstruments().map(instrument => [instrument.id, instrument.marketIdentifier.symbol]));
    const last = db.getUnifiedTransactionsByAccount(accountId)
        .filter(row => !row.isSynthetic && !chainOf(row) && (adapter?.ownsAsset?.(row.assetSymbol || symbols.get(row.instrumentId)) ?? true))
        .map(row => row.transactionDate)
        .sort()
        .pop();
    if (!last || Number.isNaN(Date.parse(last))) return '';
    const next = new Date(last);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
}

/** First day proposed to read a wallet again: the one it has, else the one that counts nothing twice. '' for its first operation. */
export function proposedWalletStart({ mode, historyStartDate, sourceId, accountMap }: SafeConnection): string {
    if (mode === 'history') return historyStartDate?.slice(0, 10) ?? '';
    const chain = walletChainOf(sourceId);
    const [accountId] = Object.values(accountMap);
    return chain && accountId ? suggestWalletStart(chain, accountId) : '';
}
