/**
 * Chains and tokens tracked for watch-only wallets (TGLA-221, TGLA-359).
 *
 * Only well-known tokens are read, on purpose: wallets receive unsolicited "airdrop" tokens that
 * are worthless or scams, and listing every token would put them in the portfolio. A token the user
 * exchanged for is followed too (`walletTokens.ts`). Contracts and decimals were checked on-chain
 * (symbol() / decimals(), getAccountInfo) on 2026-11-20 and 2026-12-22.
 * Balances come from PublicNode's free, keyless RPC endpoints; transactions from public indexers
 * (Blockscout, Routescan). Both allow browser calls (CORS).
 */
import type { Indexer } from './evmIndexer';

export interface WalletAsset {
    symbol: string;
    name: string;
    coingeckoId: string;
    decimals: number;
}

/**
 * Tokens that pay their rewards by making the balance grow, with no transaction (checked on CoinGecko's list,
 * 2026-12-22): that growth is an income, not a gap in the history. Those that gain value instead (wstETH, rETH) are not.
 */
const GROWING_COINS: ReadonlySet<string> = new Set([
    'staked-ether', 'ether-fi-staked-eth', 'origin-ether', 'super-oeth', 'origin-dollar', 'mountain-protocol-usdm',
]);
/** The deposits of Aave (`aave-v3-usdc`…) grow too; these other coins only share the name */
const LENDING_PREFIX = 'aave-';
const OTHER_AAVE_COINS: ReadonlySet<string> = new Set(['aave-ghost-cat', 'aave-stkgho', 'aave-balancer-pool-token', 'aave-yvault']);

/** Whether the balance of a coin grows on its own, from its CoinGecko id. */
export const growsAlone = (coingeckoId: string | undefined): boolean => coingeckoId !== undefined
    && (GROWING_COINS.has(coingeckoId) || (coingeckoId.startsWith(LENDING_PREFIX) && !OTHER_AAVE_COINS.has(coingeckoId)));

export interface EvmToken extends WalletAsset {
    contract: string;
}

export interface EvmChain {
    chainId: number;
    /** Network recorded on the instruments. */
    network: string;
    rpcUrl: string;
    native: WalletAsset;
    tokens: EvmToken[];
    /** Token that wraps the native coin one for one (WETH, WPOL, WAVAX), among `tokens` */
    wrapped: string;
    /** Indexers that list the transactions of an address, the first that answers is used */
    indexers: readonly Indexer[];
    /** About a day of blocks, read again at each sync: an indexer may list some transfers late */
    blocksPerDay: number;
    /** Name of the chain in CoinGecko's token list */
    coingeckoPlatform: string;
}

const ETH: WalletAsset = { symbol: 'ETH', name: 'Ethereum', coingeckoId: 'ethereum', decimals: 18 };
const USDC = (contract: string): EvmToken => ({ symbol: 'USDC', name: 'USD Coin', coingeckoId: 'usd-coin', decimals: 6, contract });
const USDT = (contract: string): EvmToken => ({ symbol: 'USDT', name: 'Tether', coingeckoId: 'tether', decimals: 6, contract });
const WETH = (contract: string): EvmToken => ({ symbol: 'WETH', name: 'Wrapped Ether', coingeckoId: 'weth', decimals: 18, contract });
/** A page of 1,000 token transfers takes it half a minute, one of 100 about three seconds (2026-12-22). */
const routescan = (chainId: number): Indexer => ({ api: 'etherscan', url: `https://api.routescan.io/v2/network/mainnet/evm/${chainId}/etherscan/api`, pageSize: 100 });
const blockscout = (url: string): Indexer => ({ api: 'blockscout', url });

export const EVM_CHAINS: readonly EvmChain[] = [
    {
        chainId: 1,
        network: 'ethereum',
        rpcUrl: 'https://ethereum-rpc.publicnode.com',
        native: ETH,
        tokens: [
            USDC('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'),
            USDT('0xdAC17F958D2ee523a2206206994597C13D831ec7'),
            { symbol: 'DAI', name: 'Dai', coingeckoId: 'dai', decimals: 18, contract: '0x6B175474E89094C44Da98b954EedeAC495271d0F' },
            WETH('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'),
            { symbol: 'WBTC', name: 'Wrapped Bitcoin', coingeckoId: 'wrapped-bitcoin', decimals: 8, contract: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' },
            { symbol: 'LINK', name: 'Chainlink', coingeckoId: 'chainlink', decimals: 18, contract: '0x514910771AF9Ca656af840dff83E8264EcF986CA' },
            { symbol: 'UNI', name: 'Uniswap', coingeckoId: 'uniswap', decimals: 18, contract: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984' },
            { symbol: 'STETH', name: 'Lido Staked Ether', coingeckoId: 'staked-ether', decimals: 18, contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84' },
        ],
        wrapped: 'WETH',
        indexers: [routescan(1), blockscout('https://eth.blockscout.com')],
        blocksPerDay: 7_200,
        coingeckoPlatform: 'ethereum',
    },
    {
        chainId: 42161,
        network: 'arbitrum',
        rpcUrl: 'https://arbitrum-one-rpc.publicnode.com',
        native: ETH,
        tokens: [
            USDC('0xaf88d065e77c8cC2239327C5EDb3A432268e5831'),
            USDT('0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9'),
            { symbol: 'ARB', name: 'Arbitrum', coingeckoId: 'arbitrum', decimals: 18, contract: '0x912CE59144191C1204E64559FE8253a0e49E6548' },
            WETH('0x82aF49447D8a07e3bd95BD0d56f35241523fBab1'),
        ],
        wrapped: 'WETH',
        indexers: [blockscout('https://arbitrum.blockscout.com')],
        blocksPerDay: 345_600,
        coingeckoPlatform: 'arbitrum-one',
    },
    {
        chainId: 8453,
        network: 'base',
        rpcUrl: 'https://base-rpc.publicnode.com',
        native: ETH,
        tokens: [USDC('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), WETH('0x4200000000000000000000000000000000000006')],
        wrapped: 'WETH',
        indexers: [blockscout('https://base.blockscout.com')],
        blocksPerDay: 43_200,
        coingeckoPlatform: 'base',
    },
    {
        chainId: 10,
        network: 'optimism',
        rpcUrl: 'https://optimism-rpc.publicnode.com',
        native: ETH,
        tokens: [
            USDC('0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85'),
            { symbol: 'OP', name: 'Optimism', coingeckoId: 'optimism', decimals: 18, contract: '0x4200000000000000000000000000000000000042' },
            WETH('0x4200000000000000000000000000000000000006'),
        ],
        wrapped: 'WETH',
        indexers: [blockscout('https://explorer.optimism.io')],
        blocksPerDay: 43_200,
        coingeckoPlatform: 'optimistic-ethereum',
    },
    {
        chainId: 137,
        network: 'polygon',
        rpcUrl: 'https://polygon-bor-rpc.publicnode.com',
        native: { symbol: 'POL', name: 'Polygon', coingeckoId: 'polygon-ecosystem-token', decimals: 18 },
        tokens: [
            USDC('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'),
            USDT('0xc2132D05D31c914a87C6611C10748AEb04B58e8F'),
            { symbol: 'WPOL', name: 'Wrapped POL', coingeckoId: 'wmatic', decimals: 18, contract: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270' },
        ],
        wrapped: 'WPOL',
        indexers: [blockscout('https://polygon.blockscout.com')],
        blocksPerDay: 43_200,
        coingeckoPlatform: 'polygon-pos',
    },
    {
        chainId: 43114,
        network: 'avalanche',
        rpcUrl: 'https://avalanche-c-chain-rpc.publicnode.com',
        native: { symbol: 'AVAX', name: 'Avalanche', coingeckoId: 'avalanche-2', decimals: 18 },
        tokens: [
            USDC('0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E'),
            USDT('0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7'),
            { symbol: 'WAVAX', name: 'Wrapped AVAX', coingeckoId: 'wrapped-avax', decimals: 18, contract: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7' },
            { symbol: 'SAVAX', name: 'BENQI Liquid Staked AVAX', coingeckoId: 'benqi-liquid-staked-avax', decimals: 18, contract: '0x2b2C81e08f1Af8835a78Bb2A90AE924ACE0eA4bE' },
            { symbol: 'BTC.B', name: 'Avalanche Bridged Bitcoin', coingeckoId: 'bitcoin-avalanche-bridged-btc-b', decimals: 8, contract: '0x152b9d0FdC40C096757F570A51E494bd4b943E50' },
            { symbol: 'WETH.E', name: 'Avalanche Bridged Ether', coingeckoId: 'avalanche-bridged-weth-avalanche', decimals: 18, contract: '0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB' },
        ],
        wrapped: 'WAVAX',
        indexers: [routescan(43114)],
        blocksPerDay: 86_400,
        coingeckoPlatform: 'avalanche',
    },
];

/** Etherscan's own API, one address for every chain: used first when the user gave a key. */
export const ETHERSCAN_API_URL = 'https://api.etherscan.io/v2/api';

export const SOLANA_RPC_URL = 'https://solana-rpc.publicnode.com';
export const SOL: WalletAsset = { symbol: 'SOL', name: 'Solana', coingeckoId: 'solana', decimals: 9 };

/** SPL tokens read on Solana wallets, by mint. */
export const SOLANA_TOKENS: Readonly<Record<string, WalletAsset>> = {
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: 'USDC', name: 'USD Coin', coingeckoId: 'usd-coin', decimals: 6 },
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: 'USDT', name: 'Tether', coingeckoId: 'tether', decimals: 6 },
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: 'JUP', name: 'Jupiter', coingeckoId: 'jupiter-exchange-solana', decimals: 6 },
    mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { symbol: 'MSOL', name: 'Marinade Staked SOL', coingeckoId: 'msol', decimals: 9 },
    J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: { symbol: 'JITOSOL', name: 'Jito Staked SOL', coingeckoId: 'jito-staked-sol', decimals: 9 },
    DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: 'BONK', name: 'Bonk', coingeckoId: 'bonk', decimals: 5 },
};

/** Exact decimal string of an integer amount in base units (no floating-point rounding). */
export function formatUnits(amount: bigint, decimals: number): string {
    const negative = amount < 0n;
    const digits = (negative ? -amount : amount).toString().padStart(decimals + 1, '0');
    const whole = digits.slice(0, digits.length - decimals);
    const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '');
    return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** RUNE and TCY, the two coins of THORChain a wallet holds (amounts in 1e8). */
export const THORCHAIN_ASSETS: Readonly<Record<string, WalletAsset>> = {
    rune: { symbol: 'RUNE', name: 'THORChain', coingeckoId: 'thorchain', decimals: 8 },
    tcy: { symbol: 'TCY', name: 'TCY', coingeckoId: 'tcy', decimals: 8 },
};
export const BTC: WalletAsset = { symbol: 'BTC', name: 'Bitcoin', coingeckoId: 'bitcoin', decimals: 8 };

/** CoinGecko id of every built-in asset, by symbol: a token found in a wallet never takes one of these names. */
export const ASSET_IDS: ReadonlyMap<string, string> = new Map(
    [BTC, SOL, ...Object.values(THORCHAIN_ASSETS), ...Object.values(SOLANA_TOKENS), ...EVM_CHAINS.flatMap(chain => [chain.native, ...chain.tokens])]
        .map(asset => [asset.symbol, asset.coingeckoId])
);

/** Symbols a wallet source manages: a snapshot of that wallet only ever closes these. */
export const EVM_SYMBOLS: ReadonlySet<string> = new Set(
    EVM_CHAINS.flatMap(chain => [chain.native.symbol, ...chain.tokens.map(token => token.symbol)])
);
export const SOLANA_SYMBOLS: ReadonlySet<string> = new Set([SOL.symbol, ...Object.values(SOLANA_TOKENS).map(token => token.symbol)]);
