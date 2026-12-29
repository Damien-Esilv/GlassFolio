/**
 * Brands of the public sync page (TGLA-263): banks read by Woob, SnapTrade brokers and wallet networks, each
 * with its official icon, either bundled from Simple Icons or a small file of public/brands/ that is safe to serve.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { SHOWCASE_BANKS, SHOWCASE_BANK_ROWS, showcaseBanksOfRow } from '../../../src/config/showcaseBanks';
import { AI_CLIENT_ICONS, AI_PROVIDERS, SNAPTRADE_BROKERS, WALLET_NETWORKS, type BrandIcon } from '../../../src/config/syncBrands';
import type { AIProviderType } from '../../../src/services/ai/types';
import { MCP_CLIENTS } from '../../../src/config/mcpClients';
import { EVM_CHAINS } from '../../../src/services/connectors/sources/walletAssets';

const root = path.resolve(__dirname, '../../..');
const iconsDir = path.join(root, 'public/brands');
const files = readdirSync(iconsDir).filter((name) => !name.startsWith('.'));
const icons: BrandIcon[] = [...[...SHOWCASE_BANKS, ...SNAPTRADE_BROKERS, ...WALLET_NETWORKS].map((brand) => brand.icon), ...Object.values(AI_CLIENT_ICONS), ...AI_PROVIDERS.map((provider) => provider.icon)];
const iconFile = (icon: BrandIcon): string | undefined => ('file' in icon ? icon.file : undefined);

describe('Brands of the public sync page', () => {
  it('names each Woob module once, on one of the two rows', () => {
    const modules = SHOWCASE_BANKS.map((bank) => bank.module);
    expect(new Set(modules).size).toBe(modules.length);
    for (const bank of SHOWCASE_BANKS) {
      expect(bank.module).toMatch(/^[a-z0-9]+$/);
      expect(bank.name.trim()).toBe(bank.name);
      expect(SHOWCASE_BANK_ROWS).toContain(bank.row);
    }
    expect(SHOWCASE_BANK_ROWS.reduce((count, row) => count + showcaseBanksOfRow(row).length, 0)).toBe(SHOWCASE_BANKS.length);
  });

  it('starts with the bank checked on a real account, and leaves out the ones that cannot be offered today', () => {
    expect(SHOWCASE_BANKS[0]).toMatchObject({ module: 'boursorama', name: 'BoursoBank' });
    // Caisse d'Épargne waits for a Woob fix; Crédit du Nord is now Société Générale; ING and AXA Banque left French retail banking
    for (const blocked of ['caissedepargne', 'creditdunord', 'ing', 'axabanque']) {
      expect(SHOWCASE_BANKS.some((bank) => bank.module === blocked)).toBe(false);
    }
  });

  it('lists the networks the wallets really read', () => {
    expect(WALLET_NETWORKS.map((network) => network.id)).toEqual(['bitcoin', ...EVM_CHAINS.map((chain) => chain.network), 'solana', 'thorchain']);
  });

  it('has an official icon for every AI client of the shared list', () => {
    for (const client of MCP_CLIENTS) expect(AI_CLIENT_ICONS[client.id], client.id).toBeDefined();
  });

  it('shows every provider the built-in assistant connects to, once, with Ollama as the only local one', () => {
    // Fails to compile when a provider is added to AIProviderType without its entry here
    const everyProvider: Record<Exclude<AIProviderType, 'mock'>, true> = { openai: true, anthropic: true, gemini: true, groq: true, openrouter: true, ollama: true };
    expect(AI_PROVIDERS.map((provider) => provider.id).sort()).toEqual(Object.keys(everyProvider).sort());
    expect(AI_PROVIDERS.filter((provider) => provider.local).map((provider) => provider.id)).toEqual(['ollama']);
    // Ollama's black llama on white, as on ollama.com; Gemini's multicolour sparkle from gemini.google.com
    expect(AI_PROVIDERS.find((provider) => provider.id === 'ollama')?.icon).toMatchObject({ onTile: true });
    expect(AI_PROVIDERS.find((provider) => provider.id === 'gemini')?.icon).toEqual({ file: 'gemini.webp', padded: true });
    expect(AI_PROVIDERS.find((provider) => provider.id === 'openrouter')?.icon).toEqual({ file: 'openrouter.webp' });
  });

  it('points every icon at a file of public/brands, and every file there at a brand', () => {
    const referenced = new Set(icons.map(iconFile).filter((file): file is string => Boolean(file)));
    expect([...referenced].sort()).toEqual([...files].sort());
  });

  it('serves only small icons: WebP files, or SVG without script, event handler, embedded object or outside link', () => {
    for (const file of files) {
      const full = path.join(iconsDir, file);
      expect(statSync(full).size, file).toBeLessThan(12_000);
      if (file.endsWith('.webp')) {
        const head = readFileSync(full);
        expect(head.subarray(0, 4).toString('latin1'), file).toBe('RIFF');
        expect(head.subarray(8, 12).toString('latin1'), file).toBe('WEBP');
        continue;
      }
      expect(file, 'only .webp and .svg icons').toMatch(/\.svg$/);
      const svg = readFileSync(full, 'utf8');
      expect(svg, file).toMatch(/^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]/);
      expect(svg, file).not.toMatch(/<script|<foreignObject|<iframe|<embed|<object|<style/i);
      expect(svg, file).not.toMatch(/\son[a-z]+\s*=/i);
      expect(svg, file).not.toMatch(/(?:xlink:)?href\s*=\s*["'](?!#)/i);
      expect(svg, file).not.toMatch(/url\(\s*["']?(?!#)/i);
    }
  });
});
