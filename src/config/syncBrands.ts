import { Mountain, Zap, type LucideIcon } from 'lucide-react';
import { siBinance, siBitcoin, siClaude, siCoinbase, siCursor, siEthereum, siOllama, siOptimism, siPolygon, siSolana, type SimpleIcon } from 'simple-icons';
import type { AIProviderType } from '../services/ai/types';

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
  /** `onTile`: the glyph in its brand colour on the light tile, as the brand shows it (Ollama's black llama on white) */
  | { simple: SimpleIcon; onTile?: boolean }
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

/**
 * Networks the watch-only wallets read (bitcoinWallet.ts, evmWallet.ts, solanaWallet.ts, thorchainWallet.ts).
 * Avalanche and THORChain are not in Simple Icons: they show a neutral glyph.
 */
export const WALLET_NETWORKS: readonly SyncBrand[] = [
  { id: 'bitcoin', name: 'Bitcoin', icon: { simple: siBitcoin } },
  { id: 'ethereum', name: 'Ethereum', icon: { simple: siEthereum } },
  { id: 'arbitrum', name: 'Arbitrum', icon: { file: 'arbitrum.webp' } },
  { id: 'base', name: 'Base', icon: { file: 'base.webp' } },
  { id: 'optimism', name: 'Optimism', icon: { simple: siOptimism } },
  { id: 'polygon', name: 'Polygon', icon: { simple: siPolygon } },
  { id: 'avalanche', name: 'Avalanche', icon: { glyph: Mountain } },
  { id: 'solana', name: 'Solana', icon: { simple: siSolana } },
  { id: 'thorchain', name: 'THORChain', icon: { glyph: Zap } },
];

/**
 * Icons of the AI clients of src/config/mcpClients.json (AI page), keyed by client id. Antigravity's comes from
 * antigravity.google; Codex shows the OpenAI icon of openai.com.
 */
export const AI_CLIENT_ICONS: Readonly<Record<string, BrandIcon>> = {
  antigravity: { file: 'antigravity.webp' },
  cursor: { simple: siCursor },
  'claude-code': { simple: siClaude },
  'claude-desktop': { simple: siClaude },
  codex: { file: 'codex.webp' },
};

/** A provider of the built-in assistant (AIProviderType), shown on the AI page */
export interface AiProviderBrand {
  id: Exclude<AIProviderType, 'mock'>;
  name: string;
  icon: BrandIcon;
  /** Runs on the user's machine: no API key */
  local?: boolean;
}

/**
 * Providers the built-in assistant connects to with the user's own API key, then Ollama, which runs it locally
 * (src/services/ai/types.ts AIProviderType; a test keeps both lists equal). OpenAI shows the icon of openai.com,
 * Gemini, Groq and OpenRouter the ones of their own sites (OpenRouter's current yellow-green mark); Claude and
 * Ollama come from Simple Icons.
 */
export const AI_PROVIDERS: readonly AiProviderBrand[] = [
  { id: 'openai', name: 'OpenAI', icon: { file: 'codex.webp' } },
  { id: 'anthropic', name: 'Anthropic Claude', icon: { simple: siClaude } },
  { id: 'gemini', name: 'Google Gemini', icon: { file: 'gemini.webp', padded: true } },
  { id: 'groq', name: 'Groq', icon: { file: 'groq.webp' } },
  { id: 'openrouter', name: 'OpenRouter', icon: { file: 'openrouter.webp' } },
  { id: 'ollama', name: 'Ollama', icon: { simple: siOllama, onTile: true }, local: true },
];
