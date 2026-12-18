/**
 * WatchCharts price of a watch with the user's own key (Epic E34, TGLA-287): the key from the vault, the two
 * documented calls (search by brand and reference, then info by UUID), the UUID kept for the next time, the errors,
 * the CSP and the AI tool. The API is answered by a fake fetch: the real answers could not be read (paid access,
 * documentation behind a bot check), so the parsing is tested on several plausible shapes.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import enPortfolio from '../../../../locales/en/portfolio.json';
import frPortfolio from '../../../../locales/fr/portfolio.json';
import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { secretsService } from '../../../../src/services/security/secretsService';
import { createManualAsset } from '../../../../src/services/portfolio/manualAssetService';
import {
  WATCHCHARTS_API_URL, fetchWatchPrice, priceFromInfo, refreshWatchPrice, uuidFromSearch, watchQueryOf,
} from '../../../../src/services/portfolio/watchPrice';
import { aiToolRegistry } from '../../../../src/services/ai/aiToolRegistry';
import '../../../../src/services/ai/tools';
import { getWatchMarketPriceTool } from '../../../../src/services/ai/tools/manualAssetTools';
import { buildContentSecurityPolicy } from '../../../../server/securityHeaders.mjs';

const ACCOUNT = 'acc-assets';
const KEY = 'wc-test-key-0001';
const noWait = (): Promise<void> => Promise.resolve();

const calls: Array<{ url: string; key: string | null }> = [];
let status = 200;
const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = String(input);
  calls.push({ url, key: new Headers(init?.headers).get('x-api-key') });
  if (status !== 200) return new Response('{"message":"error"}', { status });
  if (url.startsWith(`${WATCHCHARTS_API_URL}/search/watch`)) {
    const reference = new URL(url).searchParams.get('reference');
    return new Response(JSON.stringify(reference === '126610LN'
      ? { results: [{ uuid: 'uuid-other', reference: '126610LV' }, { uuid: 'uuid-sub', reference: '126610LN', brand: 'Rolex' }] }
      : { results: [] }));
  }
  if (url.startsWith(`${WATCHCHARTS_API_URL}/watch/info`)) {
    return new Response(JSON.stringify({ uuid: 'uuid-sub', name: 'Rolex Submariner Date 126610LN', market_price: 13250, dealer_price: '14,100' }));
  }
  return new Response('not found', { status: 404 });
});

beforeEach(async () => {
  localStorage.clear();
  calls.length = 0;
  status = 200;
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('watch@example.test', 'Watch-Price-Test-Key-2026!#', 'Watch');
  db.saveInstitutes([{ id: 'inst-assets', ownerId: 'u', name: 'Assets', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-assets', name: 'Assets', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const addWatch = async (model = '126610LN'): Promise<string> => {
  const result = await createManualAsset({
    type: 'collectible', name: 'Submariner', accountId: ACCOUNT, purchaseDate: '2021-05-01', quantity: 1, unitPrice: 9_500,
    details: { kind: 'collectible', category: 'watch', brand: 'Rolex', model },
  });
  if (result.success === false) throw new Error(result.error);
  return result.instrument.id;
};

describe('answers', () => {
  it('takes the UUID whose reference matches, wherever the list sits', () => {
    expect(uuidFromSearch({ results: [{ uuid: 'a', reference: '116500LN' }, { uuid: 'b', reference: '126610 LN' }] }, '126610LN')).toBe('b');
    expect(uuidFromSearch([{ uuid: 'only' }], '1')).toBe('only');
    expect(uuidFromSearch({ data: { watches: [{ uuid: 'deep' }] } }, '1')).toBe('deep');
    expect(uuidFromSearch({ results: [] }, '1')).toBeUndefined();
  });

  it('reads the market and dealer prices, USD unless the answer names a currency', () => {
    expect(priceFromInfo({ market_price: 13250, dealer_price: '14,100', name: 'Sub' })).toEqual({ marketPrice: 13250, dealerPrice: 14100, currency: 'USD', name: 'Sub' });
    expect(priceFromInfo({ watch: { market_price: '9800.50', currency: 'eur' } })).toEqual({ marketPrice: 9800.5, currency: 'EUR' });
    expect(priceFromInfo({ market_price: null })).toBeUndefined();
  });

  it('needs a watch with its brand and reference', () => {
    expect(() => watchQueryOf({ kind: 'collectible', category: 'art', brand: 'X', model: 'Y' })).toThrow('not_a_watch');
    expect(() => watchQueryOf({ kind: 'collectible', category: 'watch', brand: 'Rolex' })).toThrow('missing_reference');
  });
});

describe('fetchWatchPrice', () => {
  it('searches, waits, then reads the info with the key in the x-api-key header', async () => {
    const wait = vi.fn(noWait);
    const price = await fetchWatchPrice({ brand: 'Rolex', reference: '126610LN' }, KEY, '2026-12-05', wait);
    expect(price).toEqual({
      date: '2026-12-05', uuid: 'uuid-sub', brand: 'Rolex', reference: '126610LN',
      marketPrice: 13250, dealerPrice: 14100, currency: 'USD', name: 'Rolex Submariner Date 126610LN',
    });
    expect(calls.map(call => call.url)).toEqual([
      `${WATCHCHARTS_API_URL}/search/watch?brand_name=Rolex&reference=126610LN`,
      `${WATCHCHARTS_API_URL}/watch/info?uuid=uuid-sub`,
    ]);
    expect(calls.every(call => call.key === KEY)).toBe(true);
    expect(wait).toHaveBeenCalledWith(1100);
  });

  it('turns HTTP answers into error codes', async () => {
    await expect(fetchWatchPrice({ brand: 'Rolex', reference: 'nope' }, KEY, '2026-12-05', noWait)).rejects.toThrow('not_found');
    for (const [code, error] of [[401, 'unauthorized'], [429, 'rate_limited'], [500, 'network']] as const) {
      status = code;
      await expect(fetchWatchPrice({ brand: 'Rolex', reference: '126610LN' }, KEY, '2026-12-05', noWait)).rejects.toThrow(error);
    }
  });
});

describe('refreshWatchPrice', () => {
  it('asks for a key first, then keeps the price and reuses the UUID', async () => {
    const id = await addWatch();
    await expect(refreshWatchPrice(id, undefined, noWait)).rejects.toThrow('no_key');
    expect(calls).toEqual([]);

    await secretsService.saveSecret('watchcharts', 'WatchCharts', KEY);
    const first = await refreshWatchPrice(id, undefined, noWait);
    expect(first.marketPrice).toBe(13250);
    expect(db.getInstruments().find(item => item.id === id)?.watchPrice).toEqual(first);
    expect(calls).toHaveLength(2);

    await refreshWatchPrice(id, undefined, noWait);
    expect(calls).toHaveLength(3);
    expect(calls[2].url).toContain('/watch/info?uuid=uuid-sub');
  });

  it('is an AI tool that needs confirmation, since it spends credits', async () => {
    expect(aiToolRegistry.getTool('get_watch_market_price')?.requiresConfirmation).toBe(true);
    const id = await addWatch();
    expect(await getWatchMarketPriceTool.execute({ instrumentId: id })).toEqual({ success: false, error: 'no_key' });
    await secretsService.saveSecret('watchcharts', 'WatchCharts', KEY);
    const result = await getWatchMarketPriceTool.execute({ instrumentId: id });
    expect(result).toMatchObject({ success: true, price: { marketPrice: 13250, currency: 'USD' } });
  });
});

describe('setup', () => {
  it('lets the browser reach the WatchCharts API, online and local', () => {
    for (const profile of ['cloud', 'local'] as const) {
      const connect = String(buildContentSecurityPolicy(profile)).split(';').find(part => part.trim().startsWith('connect-src')) ?? '';
      expect(connect).toContain('https://api.watchcharts.com');
    }
  });

  it('has the texts in English and French', () => {
    for (const texts of [enPortfolio, frPortfolio]) {
      expect(Object.keys(texts.watchPrice.errors).sort()).toEqual(
        ['missing_reference', 'network', 'no_key', 'no_price', 'not_a_watch', 'not_found', 'rate_limited', 'record', 'unauthorized'],
      );
    }
  });
});
