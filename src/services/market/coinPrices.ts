/**
 * Prices of coins by their CoinGecko id, in US dollars, from DefiLlama's public API (Epic E55 — TGLA-358): no key, browser
 * calls allowed, the whole history of a coin where CoinGecko's public API stops at one year.
 */
import { z } from '../../config/zodRuntime';

const ORIGIN = 'https://coins.llama.fi';
const REQUEST_TIMEOUT_MS = 12_000;
/** Points a request may ask. */
export const MAX_SERIES_POINTS = 500;
/** How far from the asked time a price may be, for each period */
const SEARCH_WIDTH: Readonly<Record<SeriesPeriod, string>> = { '1h': '30m', '4h': '2h', '1d': '6h', '1w': '1d' };
const COIN_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export type SeriesPeriod = '1h' | '4h' | '1d' | '1w';

export interface CoinPricePoint {
    /** Milliseconds */
    timestamp: number;
    /** US dollars */
    price: number;
}

const SeriesSchema = z.object({
    coins: z.record(z.string(), z.object({ prices: z.array(z.object({ timestamp: z.number(), price: z.number() })) })),
});
const CurrentSchema = z.object({ coins: z.record(z.string(), z.object({ price: z.number() })) });

async function getJson(path: string): Promise<unknown> {
    try {
        const response = await fetch(`${ORIGIN}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        return response.ok ? await response.json() : null;
    } catch {
        return null;
    }
}

/** Prices of a coin from a moment on, one per period. Empty when the coin is unknown, null when the source did not answer. */
export async function fetchCoinSeries(coinId: string, startMs: number, points: number, period: SeriesPeriod): Promise<CoinPricePoint[] | null> {
    if (!COIN_ID.test(coinId)) return null;
    const query = `start=${Math.floor(startMs / 1000)}&span=${Math.min(points, MAX_SERIES_POINTS)}&period=${period}&searchWidth=${SEARCH_WIDTH[period]}`;
    const parsed = SeriesSchema.safeParse(await getJson(`/chart/coingecko:${coinId}?${query}`));
    if (!parsed.success) return null;
    return (parsed.data.coins[`coingecko:${coinId}`]?.prices ?? [])
        .filter(point => point.price > 0)
        .map(point => ({ timestamp: point.timestamp * 1000, price: point.price }));
}

/** Current prices, by coin id. A coin the source does not know is left out. */
export async function fetchCurrentCoinPrices(coinIds: readonly string[]): Promise<Record<string, number>> {
    const ids = [...new Set(coinIds)].filter(id => COIN_ID.test(id));
    if (ids.length === 0) return {};
    const parsed = CurrentSchema.safeParse(await getJson(`/prices/current/${ids.map(id => `coingecko:${id}`).join(',')}`));
    if (!parsed.success) return {};
    return Object.fromEntries(ids.flatMap(id => {
        const price = parsed.data.coins[`coingecko:${id}`]?.price;
        return price !== undefined && price > 0 ? [[id, price]] : [];
    }));
}
