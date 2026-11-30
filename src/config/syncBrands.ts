import type { LucideIcon } from 'lucide-react';
import { siBinance, siBitcoin, siClaude, siCoinbase, siCursor, siEthereum, siOllama, siOptimism, siPolygon, siSolana, type SimpleIcon } from 'simple-icons';

/**
 * Brands shown on the public sync page (TGLA-263): the brokers reached through SnapTrade and the networks the
 * watch-only wallets read. Marketing-only lists: the app gets its real lists from SnapTrade and from
 * src/services/connectors/sources/walletAssets.ts.
 *
 * Each brand shows its official icon: a file of public/brands/ (taken from the brand's own website, cleaned and
 * scaled down; see tests/unit/config/showcaseBanks.test.ts) or, when the brand is in Simple Icons (CC0, already
 * bundled for the merchant logos), the icon drawn from its path and brand colour. Nothing is fetched at run time.
 */
export type BrandIcon =
  /** Square icon file in public/brands/; `padded` for a transparent mark drawn on the light tile */
  | { file: string; padded?: boolean }
  | { simple: SimpleIcon }
  /** No free brand icon: a neutral glyph in the site's colours */
  | { glyph: LucideIcon };

export interface SyncBrand {
  id: string;
  name: string;
  icon: BrandIcon;
}

/** Brokers the app names for SnapTrade Personal (settings.connections.snaptrade.description), about 40 others too. */
export const SNAPTRADE_BROKERS: readonly SyncBrand[] = [
  { id: 'interactivebrokers', name: 'Interactive Brokers', icon: { file: 'interactivebrokers.webp' } },
  { id: 'trading212', name: 'Trading 212', icon: { file: 'trading212.webp' } },
  { id: 'degiro', name: 'DEGIRO', icon: { file: 'degiro.webp' } },
  { id: 'etoro', name: 'eToro', icon: { file: 'etoro.webp' } },
  { id: 'bux', name: 'BUX', icon: { file: 'bux.webp' } },
  { id: 'xtb', name: 'XTB', icon: { file: 'xtb.webp' } },
  { id: 'robinhood', name: 'Robinhood', icon: { file: 'robinhood.webp' } },
  { id: 'binance', name: 'Binance', icon: { simple: siBinance } },
  { id: 'kraken', name: 'Kraken', icon: { file: 'kraken.webp' } },
  { id: 'coinbase', name: 'Coinbase', icon: { simple: siCoinbase } },
];

/** Networks the watch-only wallets read (bitcoinWallet.ts, evmWallet.ts, solanaWallet.ts). */
export const WALLET_NETWORKS: readonly SyncBrand[] = [
  { id: 'bitcoin', name: 'Bitcoin', icon: { simple: siBitcoin } },
  { id: 'ethereum', name: 'Ethereum', icon: { simple: siEthereum } },
  { id: 'arbitrum', name: 'Arbitrum', icon: { file: 'arbitrum.webp' } },
  { id: 'base', name: 'Base', icon: { file: 'base.webp' } },
  { id: 'optimism', name: 'Optimism', icon: { simple: siOptimism } },
  { id: 'polygon', name: 'Polygon', icon: { simple: siPolygon } },
  { id: 'solana', name: 'Solana', icon: { simple: siSolana } },
];

/**
 * Icons of the AI clients of src/config/mcpClients.json (AI page), keyed by client id, plus Ollama, which runs
 * the built-in assistant. Antigravity's comes from antigravity.google; Codex shows the OpenAI icon of openai.com.
 */
export const AI_CLIENT_ICONS: Readonly<Record<string, BrandIcon>> = {
  antigravity: { file: 'antigravity.webp' },
  cursor: { simple: siCursor },
  'claude-code': { simple: siClaude },
  'claude-desktop': { simple: siClaude },
  codex: { file: 'codex.webp' },
  ollama: { simple: siOllama },
};
