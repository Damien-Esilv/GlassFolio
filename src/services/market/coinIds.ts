/**
 * Which coin a symbol names (Epic E55 — TGLA-358).
 *
 * Yahoo quotes a coin under its plain symbol only when that symbol was free: "ARB-USD" is another coin than Arbitrum,
 * "UNI-USD" is not quoted at all. Such a coin is priced by its CoinGecko id, like every token read in a wallet.
 */
import { ASSET_IDS } from '../connectors/sources/walletAssets';

/** Coins Yahoo quotes in several currencies under their plain symbol. */
const MAJOR_COINS: Readonly<Record<string, string>> = {
    BTC: 'bitcoin',
    ETH: 'ethereum',
    SOL: 'solana',
    ADA: 'cardano',
    XRP: 'ripple',
    DOT: 'polkadot',
    AVAX: 'avalanche-2',
    LINK: 'chainlink',
};

/**
 * Coins exchanges list under a symbol that is another coin at Yahoo, or none. Checked on 2026-12-22: Yahoo's price of the
 * 250 largest coins of CoinGecko, and of a hundred others, against CoinGecko's.
 */
const NOT_AT_YAHOO: Readonly<Record<string, string>> = {
    A: 'vaulta', AERO: 'aero', APT: 'aptos', ARB: 'arbitrum', ASTER: 'aster-2', BR: 'bedrock-token', BRETT: 'based-brett',
    CBBTC: 'coinbase-wrapped-btc', CC: 'canton-network', COMP: 'compound-governance-token', FTM: 'fantom', GMT: 'stepn',
    GMX: 'gmx', GRASS: 'grass', GRT: 'the-graph', HYPE: 'hyperliquid', IMX: 'immutable-x', IO: 'io', IP: 'story-2',
    JUP: 'jupiter-exchange-solana', KAU: 'kinesis-gold', LIT: 'lighter', LUNA: 'terra-luna-2', M: 'memecore',
    MASK: 'mask-network', MATIC: 'matic-network', ME: 'magic-eden', MET: 'meteora', MNT: 'mantle', MORPHO: 'morpho',
    MOVE: 'movement', ONE: 'harmony', PENGU: 'pudgy-penguins', PEPE: 'pepe', PI: 'pi-network', POL: 'polygon-ecosystem-token',
    POPCAT: 'popcat', PUMP: 'pump-fun', RNDR: 'render-token', S: 'sonic-3', SENT: 'sentient', SKY: 'sky', SPX: 'spx6900',
    STG: 'stargate-finance', STX: 'blockstack', SUI: 'sui', SUPER: 'superfarm', TAO: 'bittensor', TCY: 'tcy',
    TON: 'the-open-network', TRUMP: 'official-trump', UNI: 'uniswap', USD1: 'usd1-wlfi', USDE: 'ethena-usde', USDS: 'usds',
    VVV: 'venice-token', WLFI: 'world-liberty-financial', XCN: 'chain-2', ZK: 'zksync', ZRO: 'layerzero',
};

/** CoinGecko id of a coin: the one its instrument recorded, else the coin exchanges list under that symbol. */
export function coinIdOf(symbol: string, recorded?: string): string | undefined {
    const upper = symbol.trim().toUpperCase();
    return recorded || (MAJOR_COINS[upper] ?? NOT_AT_YAHOO[upper] ?? ASSET_IDS.get(upper));
}

/** Whether Yahoo's price under this symbol can be used: a coin it names the same way, or one nothing else identifies. */
export function yahooQuotes(symbol: string, recorded?: string): boolean {
    const id = coinIdOf(symbol, recorded);
    return id === undefined || MAJOR_COINS[symbol.trim().toUpperCase()] === id;
}
