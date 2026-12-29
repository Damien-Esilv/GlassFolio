/**
 * Tokens followed in watch-only wallets beyond the built-in list (Epic E55 — TGLA-359).
 *
 * Wallets receive worthless or fraudulent tokens nobody asked for, so a token is followed only when both are true: the
 * user exchanged coins for it themself, and CoinGecko lists its contract (so it has a real market price). The contract
 * decides, never the name: a fake USDC has another contract. CoinGecko's list (public, one request of a few megabytes)
 * is only loaded when a wallet exchanged for a token not looked up yet, and what it says is kept.
 */
import { appStorage } from '../storage/appStorage';
import { db } from '../db';
import type { ChainAsset } from './walletHistory';
import { ASSET_IDS, type WalletAsset } from './sources/walletAssets';

export const WALLET_TOKENS_KEY = 'glassfolio_wallet_tokens';
const LIST_URL = 'https://api.coingecko.com/api/v3/coins/list?include_platform=true';
const LIST_TIMEOUT_MS = 30_000;
/** A token CoinGecko did not list is looked up again after this long. */
const ASK_AGAIN_MS = 30 * 24 * 60 * 60 * 1000;

export interface WalletToken extends WalletAsset {
    contract: string;
}

interface StoredTokens {
    followed: Record<string, WalletAsset>;
    /** Contracts CoinGecko does not list, with the day they were looked up */
    unlisted: Record<string, string>;
}
type Store = Record<string, StoredTokens>;

function read(): Store {
    try {
        const raw = appStorage.getItem(WALLET_TOKENS_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Store : {};
    } catch {
        return {};
    }
}

interface ListedCoin { id: string; symbol: string; name: string }

/** CoinGecko's coins by contract on one chain, for the contracts asked. Null when the list cannot be read. */
async function lookUp(platform: string, contracts: ReadonlySet<string>): Promise<Map<string, ListedCoin> | null> {
    try {
        const response = await fetch(LIST_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
        if (!response.ok) return null;
        const list: unknown = await response.json();
        if (!Array.isArray(list)) return null;
        const found = new Map<string, ListedCoin>();
        for (const item of list as Array<{ id?: unknown; symbol?: unknown; name?: unknown; platforms?: Record<string, unknown> } | null>) {
            const contract = item?.platforms?.[platform];
            if (typeof contract !== 'string' || typeof item?.id !== 'string' || typeof item.symbol !== 'string' || typeof item.name !== 'string') continue;
            // Contracts of the Ethereum family are written in any case; the others (Solana) are case-sensitive
            const key = contract.startsWith('0x') ? contract.toLowerCase() : contract;
            if (contracts.has(key)) found.set(key, { id: item.id, symbol: item.symbol, name: item.name });
        }
        return found;
    } catch {
        return null;
    }
}

/** The symbol to record: the coin's own, unless another asset of the portfolio already has it. */
function freeSymbol(coin: ListedCoin, contract: string, store: Store): string {
    const symbol = coin.symbol.toUpperCase().trim();
    const otherToken = (asset: WalletAsset): boolean => asset.symbol === symbol && asset.coingeckoId !== coin.id;
    const known = ASSET_IDS.get(symbol);
    const taken = (known !== undefined && known !== coin.id)
        || Object.values(store).some(tokens => Object.values(tokens.followed).some(otherToken))
        || db.getInstruments().some(instrument => instrument.marketIdentifier.symbol.toUpperCase() === symbol
            && (instrument.type !== 'crypto' || (instrument.marketIdentifier.coingeckoId !== undefined && instrument.marketIdentifier.coingeckoId !== coin.id)));
    return taken ? `${symbol}-${contract.replace(/^0x/, '').slice(0, 4).toUpperCase()}` : symbol;
}

export const walletTokens = {
    /** Tokens followed on a chain. */
    of(network: string): WalletToken[] {
        return Object.entries(read()[network]?.followed ?? {}).map(([contract, asset]) => ({ ...asset, contract }));
    },

    /** Whether a symbol is one of the tokens followed on these chains. */
    follows(symbol: string, networks: readonly string[]): boolean {
        const store = read();
        return networks.some(network => Object.values(store[network]?.followed ?? {}).some(asset => asset.symbol === symbol.toUpperCase()));
    },

    /**
     * Looks up tokens the user exchanged for. `added` are the ones followed from now on; `complete` is false when
     * CoinGecko's list could not be read, so the same tokens have to be asked again.
     */
    async learn(network: string, platform: string, candidates: readonly ChainAsset[], now: number = Date.now()): Promise<{ added: WalletToken[]; complete: boolean }> {
        const store = read();
        const known = store[network] ?? { followed: {}, unlisted: {} };
        const asked = new Map<string, ChainAsset>();
        for (const candidate of candidates) {
            const contract = candidate.contract;
            if (!contract || known.followed[contract]) continue;
            const lastAsked = Date.parse(known.unlisted[contract] ?? '');
            if (Number.isNaN(lastAsked) || now - lastAsked > ASK_AGAIN_MS) asked.set(contract, candidate);
        }
        if (asked.size === 0) return { added: [], complete: true };
        const listed = await lookUp(platform, new Set(asked.keys()));
        if (!listed) return { added: [], complete: false };

        const added: WalletToken[] = [];
        for (const [contract, candidate] of asked) {
            const coin = listed.get(contract);
            if (!coin) {
                known.unlisted[contract] = new Date(now).toISOString().slice(0, 10);
                continue;
            }
            const asset: WalletAsset = { symbol: freeSymbol(coin, contract, { ...store, [network]: known }), name: coin.name, coingeckoId: coin.id, decimals: candidate.decimals };
            known.followed[contract] = asset;
            delete known.unlisted[contract];
            added.push({ ...asset, contract });
        }
        appStorage.setItem(WALLET_TOKENS_KEY, JSON.stringify({ ...store, [network]: known }));
        return { added, complete: true };
    },
};
