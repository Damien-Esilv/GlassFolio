/**
 * Market price of a watch from WatchCharts, with the user's own API key (TGLA-287).
 *
 * WatchCharts sells its API on a paid plan (credits, about $600 a month in 2026, 1 request per second per key), so
 * GlassFolio never ships a key: the user stores theirs in the vault (provider `watchcharts`) and each lookup spends
 * their credits. The browser calls the API directly (CORS open, `x-api-key` header allowed).
 *
 * Flow from the documentation: `GET /v3/search/watch?brand_name=&reference=` gives the watch's UUID, then
 * `GET /v3/watch/info?uuid=` gives its `market_price` (used, box and papers, global, private party) and
 * `dealer_price`. The documentation pages sit behind a bot check, so the exact shape of both answers was not read:
 * the parsing below looks for the documented field names wherever they are, and the currency is USD unless the
 * answer names another.
 */
import type { CollectibleDetails, Instrument, WatchPrice } from '../../types';
import { db, delay } from '../db';
import { secretsService } from '../security/secretsService';
import { collectibleDetailsOf } from './collectibles';
import { localDay } from './valuationHistory';

export const WATCHCHARTS_API_URL = 'https://api.watchcharts.com/v3';
/** Vault provider of the user's key */
export const WATCHCHARTS_SECRET_PROVIDER = 'watchcharts';
/** WatchCharts allows one request per second per key */
const REQUEST_GAP_MS = 1100;
const TIMEOUT_MS = 10_000;

export type WatchPriceErrorCode =
    | 'not_a_watch'
    | 'missing_reference'
    | 'no_key'
    | 'unauthorized'
    | 'not_found'
    | 'no_price'
    | 'rate_limited'
    | 'network';

export class WatchPriceFailure extends Error {
    constructor(public readonly code: WatchPriceErrorCode) {
        super(`watch price: ${code}`);
        this.name = 'WatchPriceFailure';
    }
}

type Json = unknown;

const isRecord = (value: Json): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value);

const toNumber = (value: Json): number | undefined => {
    const number = typeof value === 'string' ? Number(value.replace(/[^0-9.]/g, '')) : value;
    return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : undefined;
};

/** Every object of an answer, the answer itself first, then nested objects and arrays breadth first. */
function objectsOf(root: Json): Record<string, Json>[] {
    const found: Record<string, Json>[] = [];
    const queue: Json[] = [root];
    while (queue.length > 0 && found.length < 200) {
        const item = queue.shift();
        if (Array.isArray(item)) queue.push(...item);
        else if (isRecord(item)) {
            found.push(item);
            queue.push(...Object.values(item).filter(value => typeof value === 'object' && value !== null));
        }
    }
    return found;
}

const normalizeReference = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The UUID of the watch in a search answer: the one whose reference matches, else the first. */
export function uuidFromSearch(answer: Json, reference: string): string | undefined {
    const candidates = objectsOf(answer).filter(item => typeof item.uuid === 'string' && item.uuid);
    const wanted = normalizeReference(reference);
    const exact = candidates.find(item => typeof item.reference === 'string' && normalizeReference(item.reference) === wanted);
    return (exact ?? candidates[0])?.uuid as string | undefined;
}

/** Market price, dealer price, currency and name from an info answer. */
export function priceFromInfo(answer: Json): Pick<WatchPrice, 'marketPrice' | 'dealerPrice' | 'currency' | 'name'> | undefined {
    for (const item of objectsOf(answer)) {
        const marketPrice = toNumber(item.market_price);
        if (marketPrice === undefined) continue;
        const dealerPrice = toNumber(item.dealer_price);
        const currency = typeof item.currency === 'string' && /^[A-Za-z]{3}$/.test(item.currency) ? item.currency.toUpperCase() : 'USD';
        const name = typeof item.name === 'string' ? item.name : typeof item.watch_name === 'string' ? item.watch_name : undefined;
        return { marketPrice, ...(dealerPrice !== undefined ? { dealerPrice } : {}), currency, ...(name ? { name } : {}) };
    }
    return undefined;
}

const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

async function call(path: string, key: string): Promise<Json> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const response = await fetch(`${WATCHCHARTS_API_URL}${path}`, {
            headers: { 'x-api-key': key, Accept: 'application/json' },
            signal: controller.signal,
        });
        if (response.status === 401 || response.status === 403) throw new WatchPriceFailure('unauthorized');
        if (response.status === 404) throw new WatchPriceFailure('not_found');
        if (response.status === 429) throw new WatchPriceFailure('rate_limited');
        if (!response.ok) throw new WatchPriceFailure('network');
        return (await response.json()) as Json;
    } catch (error: unknown) {
        if (error instanceof WatchPriceFailure) throw error;
        throw new WatchPriceFailure('network');
    } finally {
        clearTimeout(timer);
    }
}

interface WatchQuery {
    brand: string;
    reference: string;
    /** UUID found before for the same brand and reference */
    knownUuid?: string;
}

/** Reads the price of one watch. `wait` spaces the two calls (one request per second per key). */
export async function fetchWatchPrice(
    query: WatchQuery,
    key: string,
    today: string = localDay(),
    wait: (ms: number) => Promise<void> = pause,
): Promise<WatchPrice> {
    let uuid = query.knownUuid;
    if (!uuid) {
        const search = await call(`/search/watch?${new URLSearchParams({ brand_name: query.brand, reference: query.reference })}`, key);
        uuid = uuidFromSearch(search, query.reference);
        if (!uuid) throw new WatchPriceFailure('not_found');
        await wait(REQUEST_GAP_MS);
    }
    const price = priceFromInfo(await call(`/watch/info?${new URLSearchParams({ uuid })}`, key));
    if (!price) throw new WatchPriceFailure('no_price');
    return { date: today, uuid, brand: query.brand, reference: query.reference, ...price };
}

/** Brand and reference of a watch held, from its details (the reference goes in the model field). */
export function watchQueryOf(details: CollectibleDetails | null | undefined): { brand: string; reference: string } {
    if (!details || details.category !== 'watch') throw new WatchPriceFailure('not_a_watch');
    const brand = details.brand?.trim() ?? '';
    const reference = details.model?.trim() ?? '';
    if (!brand || !reference) throw new WatchPriceFailure('missing_reference');
    return { brand, reference };
}

/** A key is stored in the vault for WatchCharts. */
export async function hasWatchChartsKey(): Promise<boolean> {
    return Boolean(await secretsService.getSecretByProvider(WATCHCHARTS_SECRET_PROVIDER));
}

/**
 * Reads the price of a watch held and keeps it on the asset. `details` are the facts as the form holds them now;
 * the stored ones otherwise. The UUID found is reused while the brand and reference stay the same.
 */
export async function refreshWatchPrice(
    instrumentId: string,
    details?: CollectibleDetails,
    wait?: (ms: number) => Promise<void>,
): Promise<WatchPrice> {
    await delay(50);
    const instrument: Instrument | undefined = db.getInstruments().find(item => item.id === instrumentId);
    if (!instrument) throw new WatchPriceFailure('not_a_watch');
    const query = watchQueryOf(details ?? collectibleDetailsOf(instrument));
    const key = await secretsService.getSecretByProvider(WATCHCHARTS_SECRET_PROVIDER);
    if (!key) throw new WatchPriceFailure('no_key');
    const last = instrument.watchPrice;
    const knownUuid = last && last.brand === query.brand && last.reference === query.reference ? last.uuid : undefined;
    const price = await fetchWatchPrice({ ...query, ...(knownUuid ? { knownUuid } : {}) }, key, localDay(), wait);
    db.saveInstruments(db.getInstruments().map(item => (item.id === instrumentId ? { ...item, watchPrice: price } : item)));
    return price;
}

export const watchPriceService = {
    refresh: refreshWatchPrice,
    hasKey: hasWatchChartsKey,
    last: async (instrumentId: string): Promise<WatchPrice | undefined> => {
        await delay(20);
        return db.getInstruments().find(item => item.id === instrumentId)?.watchPrice;
    },
};
