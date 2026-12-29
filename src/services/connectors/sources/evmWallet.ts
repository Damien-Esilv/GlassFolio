/**
 * Watch-only Ethereum and EVM wallet source (TGLA-221, TGLA-359): Ethereum, Arbitrum, Base, Optimism, Polygon and
 * Avalanche.
 *
 * Balances of the native coins and of the followed tokens come from PublicNode's free RPC endpoints; transactions from
 * public indexers (Blockscout, Routescan), or from Etherscan when the user stored a key in the vault. No account, browser
 * calls allowed. Balances of every chain are summed per asset (USDC on Ethereum and on Arbitrum is one USDC position).
 */
import type { ChainCursor, ConnectionCursor, ExternalAccount, NormalizedHolding } from '../../../types/connections';
import { secretsService } from '../../security/secretsService';
import { ConnectorError, keepPlace, type AdapterContext, type SourceAdapter, type WalletRead } from '../types';
import { exchangedTokens, type ChainTransaction } from '../walletHistory';
import { walletTokens } from '../walletTokens';
import { WALLET_ACCOUNT_ID } from './bitcoinWallet';
import { evmTransactions, thorchainAnswerOf, type EvmTransaction } from './evmHistory';
import { readHistory, type HistoryRead, type Indexer } from './evmIndexer';
import { hexToBigInt, rpcBatch, type RpcCall } from './jsonRpc';
import { ETHERSCAN_API_URL, EVM_CHAINS, EVM_SYMBOLS, formatUnits, type EvmChain, type EvmToken } from './walletAssets';

export const MAX_EVM_ADDRESSES = 20;
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
/** ERC-20 `balanceOf(address)` selector. */
const BALANCE_OF = '0x70a08231';
/** Calls sent in one RPC request. */
const RPC_BATCH_SIZE = 100;
/** Vault provider of the user's Etherscan key. */
export const ETHERSCAN_SECRET_PROVIDER = 'etherscan';
const NETWORKS = EVM_CHAINS.map(chain => chain.network);

export const isEvmAddress = (value: string): boolean => ADDRESS_PATTERN.test(value.trim());

const addressesOf = (ctx: AdapterContext): string[] => {
    const addresses = [...new Set((ctx.publicParams.addresses ?? []).map(address => address.trim().toLowerCase()).filter(Boolean))];
    if (addresses.length === 0 || addresses.length > MAX_EVM_ADDRESSES || !addresses.every(isEvmAddress)) {
        throw new ConnectorError('invalid_response', 'Invalid EVM address list');
    }
    return addresses;
};

const chainsOf = (ctx: AdapterContext): readonly EvmChain[] => {
    const wanted = ctx.publicParams.chainIds;
    return wanted && wanted.length > 0 ? EVM_CHAINS.filter(chain => wanted.includes(chain.chainId)) : EVM_CHAINS;
};

/** Tokens followed on a chain: the built-in ones, then those the user exchanged for. */
const tokensOf = (chain: EvmChain): EvmToken[] => {
    const builtIn = new Set(chain.tokens.map(token => token.contract.toLowerCase()));
    return [...chain.tokens, ...walletTokens.of(chain.network).filter(token => !builtIn.has(token.contract))];
};

const balanceOfCall = (contract: string, owner: string): RpcCall => ({
    method: 'eth_call',
    params: [{ to: contract, data: `${BALANCE_OF}${owner.slice(2).padStart(64, '0')}` }, 'latest'],
});

async function rpcAll(url: string, calls: readonly RpcCall[]): Promise<unknown[]> {
    const results: unknown[] = [];
    for (let start = 0; start < calls.length; start += RPC_BATCH_SIZE) results.push(...await rpcBatch(url, calls.slice(start, start + RPC_BATCH_SIZE)));
    return results;
}

/** Base-unit balances on one chain, summed over the addresses, by contract ('' for the native coin). */
async function tokenBalances(chain: EvmChain, tokens: readonly EvmToken[], addresses: readonly string[]): Promise<Map<string, bigint>> {
    const calls = addresses.flatMap(address => tokens.map(token => ({ contract: token.contract, call: balanceOfCall(token.contract, address) })));
    const results = await rpcAll(chain.rpcUrl, calls.map(entry => entry.call));
    const totals = new Map<string, bigint>();
    results.forEach((result, index) => totals.set(calls[index].contract, (totals.get(calls[index].contract) ?? 0n) + hexToBigInt(result)));
    return totals;
}

interface ChainState {
    balances: Map<string, bigint>;
    /** An address that sent a transaction, or holds something: its history is worth asking */
    used: boolean;
}

/** Balances of the native coin and the tokens, in one request; `nonces` also asks how many transactions were sent. */
async function chainState(chain: EvmChain, tokens: readonly EvmToken[], addresses: readonly string[], nonces: boolean): Promise<ChainState> {
    const calls: Array<{ key: string; call: RpcCall }> = [];
    for (const address of addresses) {
        calls.push({ key: '', call: { method: 'eth_getBalance', params: [address, 'latest'] } });
        for (const token of tokens) calls.push({ key: token.contract, call: balanceOfCall(token.contract, address) });
        if (nonces) calls.push({ key: 'nonce', call: { method: 'eth_getTransactionCount', params: [address, 'latest'] } });
    }
    const results = await rpcAll(chain.rpcUrl, calls.map(entry => entry.call));
    const totals = new Map<string, bigint>();
    results.forEach((result, index) => totals.set(calls[index].key, (totals.get(calls[index].key) ?? 0n) + hexToBigInt(result)));
    const used = [...totals.values()].some(total => total > 0n);
    totals.delete('nonce');
    return { balances: totals, used };
}

function holdingsOf(chain: EvmChain, tokens: readonly EvmToken[], balances: ReadonlyMap<string, bigint>, externalAccountId: string): NormalizedHolding[] {
    const holding = (asset: EvmChain['native'], units: bigint, contractAddress?: string): NormalizedHolding => ({
        externalAccountId,
        symbol: asset.symbol,
        name: asset.name,
        instrumentType: 'crypto',
        network: chain.network,
        contractAddress,
        coingeckoId: asset.coingeckoId,
        decimals: asset.decimals,
        quantity: formatUnits(units, asset.decimals),
        currency: 'USD',
    });
    // The native coin is always reported, even at zero: an emptied wallet must close its position
    return [
        holding(chain.native, balances.get('') ?? 0n),
        ...tokens.filter(token => (balances.get(token.contract) ?? 0n) > 0n).map(token => holding(token, balances.get(token.contract) ?? 0n, token.contract)),
    ];
}

/**
 * Coins that came from a contract or a token transfer may be the answer to an exchange the user started on another chain
 * through THORChain: only the data of the transaction says so. Read from the RPC in one go; without an answer, the coins
 * stay a deposit.
 */
async function nameExchanges(chain: EvmChain, transactions: readonly EvmTransaction[]): Promise<void> {
    const asked = transactions.filter(tx => tx.unexplained && tx.flows.some(flow => flow.asset.tracked && flow.units > 0n));
    for (let start = 0; start < asked.length; start += RPC_BATCH_SIZE) {
        const batch = asked.slice(start, start + RPC_BATCH_SIZE);
        const answers = await rpcBatch(chain.rpcUrl, batch.map(tx => ({ method: 'eth_getTransactionByHash', params: [tx.hash] }))).catch(() => []);
        answers.forEach((answer, index) => {
            const input = answer && typeof answer === 'object' ? (answer as { input?: unknown }).input : undefined;
            const swapId = typeof input === 'string' ? thorchainAnswerOf(input) : undefined;
            if (swapId) Object.assign(batch[index], { action: 'swap', swapId });
        });
    }
}

interface ChainRead {
    holdings: NormalizedHolding[];
    transactions: ChainTransaction[];
    cursor?: ChainCursor;
    warnings: string[];
}

interface WalletQuery {
    addresses: string[];
    externalAccountId: string;
    apiKey?: string;
    /** First moment the user wants recorded, in seconds */
    since?: number;
}

/** What a chain says of a history not read to its end: the rest comes with the next sync, or the network did not answer. */
const unread = (previous: ChainCursor | undefined, stopped: 'paused' | 'failed'): Pick<ChainRead, 'cursor' | 'warnings'> =>
    (stopped === 'failed' ? { cursor: keepPlace(previous, 'failed'), warnings: ['history_failed'] } : { cursor: keepPlace(previous, 'pending'), warnings: ['history_truncated'] });

async function readChain(chain: EvmChain, { addresses, externalAccountId, apiKey, since }: WalletQuery, previous: ChainCursor | undefined): Promise<ChainRead> {
    let tokens = tokensOf(chain);
    const state = await chainState(chain, tokens, addresses, true);
    const holdings = (): NormalizedHolding[] => holdingsOf(chain, tokens, state.balances, externalAccountId);
    // Never used on this chain: nothing to ask its indexer
    if (!state.used && !previous) return { holdings: holdings(), transactions: [], warnings: [] };

    const indexers: Indexer[] = [...(apiKey ? [{ api: 'etherscan' as const, url: ETHERSCAN_API_URL, chainId: chain.chainId, apiKey }] : []), ...chain.indexers];
    let history: HistoryRead;
    try {
        history = await readHistory(indexers, addresses, { from: Math.max(0, (previous?.block ?? 0) - chain.blocksPerDay), since });
    } catch (error) {
        // The balances are still good: only what happened is not known this time
        const refused = error instanceof ConnectorError && error.code === 'rate_limited';
        return { holdings: holdings(), transactions: [], ...unread(previous, refused ? 'paused' : 'failed') };
    }
    const { histories, completeFrom, stopped, resumed } = history;
    const mine = new Set(addresses);
    let transactions = evmTransactions(chain, tokens, mine, histories, completeFrom);

    const learned = await walletTokens.learn(chain.network, chain.coingeckoPlatform, exchangedTokens(transactions));
    if (learned.added.length > 0) {
        tokens = tokensOf(chain);
        for (const [contract, units] of await tokenBalances(chain, learned.added, addresses)) state.balances.set(contract, units);
        transactions = evmTransactions(chain, tokens, mine, histories, completeFrom);
    }
    await nameExchanges(chain, transactions);

    if (stopped === 'paused' || stopped === 'failed') return { holdings: holdings(), transactions, ...unread(previous, stopped) };
    const lastBlock = transactions.reduce((last, tx) => Math.max(last, tx.block), previous?.block ?? 0);
    return {
        holdings: holdings(),
        transactions,
        // A token could not be looked up: the same transactions are read again next time
        cursor: learned.complete ? { block: lastBlock, ...(resumed ? { pending: true } : {}) } : keepPlace(previous, 'failed'),
        warnings: stopped ? ['history_truncated'] : [],
    };
}

export const evmWalletSource: SourceAdapter = {
    id: 'wallet_evm',
    transport: 'direct',
    capabilities: { holdings: true, history: true },
    credentialFields: [],
    ownsAsset: (symbol?: string) => Boolean(symbol && (EVM_SYMBOLS.has(symbol.toUpperCase()) || walletTokens.follows(symbol, NETWORKS))),

    async listExternalAccounts(ctx: AdapterContext): Promise<ExternalAccount[]> {
        const addresses = addressesOf(ctx);
        await rpcBatch(EVM_CHAINS[0].rpcUrl, [{ method: 'eth_getBalance', params: [addresses[0], 'latest'] }]);
        return [{ externalId: WALLET_ACCOUNT_ID, name: 'Ethereum & EVM', currency: 'ETH' }];
    },

    async fetchHoldings(ctx: AdapterContext, externalAccountId: string): Promise<NormalizedHolding[]> {
        const addresses = addressesOf(ctx);
        const holdings: NormalizedHolding[] = [];
        for (const chain of chainsOf(ctx)) {
            const tokens = tokensOf(chain);
            const { balances } = await chainState(chain, tokens, addresses, false);
            holdings.push(...holdingsOf(chain, tokens, balances, externalAccountId));
        }
        return holdings;
    },

    async fetchWallet(ctx: AdapterContext, externalAccountId: string, cursor?: ConnectionCursor): Promise<WalletRead> {
        const addresses = addressesOf(ctx);
        const apiKey = (await secretsService.getSecretByProvider(ETHERSCAN_SECRET_PROVIDER).catch(() => null)) ?? undefined;
        const chains = chainsOf(ctx);
        const since = ctx.historyFrom ? Date.parse(ctx.historyFrom) / 1000 : undefined;
        // One chain after the other would take minutes: they are read side by side
        const reads = await Promise.all(chains.map(chain => readChain(chain, { addresses, externalAccountId, apiKey, since }, cursor?.chains?.[chain.network])));
        return {
            holdings: reads.flatMap(read => read.holdings),
            transactions: reads.flatMap(read => read.transactions),
            chains: Object.fromEntries(reads.flatMap((read, index) => (read.cursor ? [[chains[index].network, read.cursor]] : []))),
            warnings: [...new Set(reads.flatMap(read => read.warnings))],
        };
    },
};
