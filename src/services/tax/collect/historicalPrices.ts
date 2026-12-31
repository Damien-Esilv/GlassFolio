/**
 * Market prices of cryptoassets on a given day, for the tax computation (Epic E55 — TGLA-358, TGLA-368).
 *
 * French tax values the whole crypto portfolio on the day of each cession: the price of each asset held that day is
 * needed, not the last one seen in the journal. The major coins come from Yahoo Finance in the tax currency (BTC-EUR,
 * ETH-GBP…), through the same proxy or relay as the other prices. The others are asked by their id, because Yahoo gives
 * some symbols to another coin: DefiLlama's daily prices in dollars, at the ECB's rate of the day, then CoinGecko's public
 * API for the last year. Yahoo is asked by symbol for a coin nothing else identifies.
 *
 * Every price used is kept for good in the vault (`glassfolio_tax_prices`): once read, a day never needs the network
 * again, even when the source stops serving it. Only the days asked for are kept, today's price never is (the day is not
 * over). A day without a close uses the last close at most a few days before.
 *
 * An asset no source quotes (a delisted or obscure token) can be priced by hand, day by day: a manual price answers
 * only when no market price does, and is kept apart (`glassfolio_tax_manual_prices`).
 */
import { coinIdOf, yahooQuotes } from '../../market/coinIds';
import { fetchCoinSeries, MAX_SERIES_POINTS } from '../../market/coinPrices';
import { fetchYahoo } from '../../market/yahooClient';
import type { CryptoPriceLookup } from '../engine/cryptoRows';
import { readDatedValues, setDatedValue, writeDatedValues, type DatedValues } from './datedValues';
import { loadTaxRates, type RateLookup } from './historicalRates';

const PRICES_KEY = 'glassfolio_tax_prices';
const MANUAL_KEY = 'glassfolio_tax_manual_prices';
const DAY_MS = 24 * 3600 * 1000;
/** A close at most this many days before the asked day still counts as that day's price */
const MAX_GAP_DAYS = 4;

/** day → close */
type Closes = Record<string, number>;

export interface ManualPrice {
    symbol: string;
    day: string;
    currency: string;
    price: number;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** The prices typed by hand: currency → symbol → day → price. */
export const readManualPrices = (): DatedValues => readDatedValues(MANUAL_KEY);

/** Prices typed by hand, for days no source quotes. A price of 0 or less removes the entry. Throws on an invalid day or symbol. */
export function setManualPrices(entries: readonly ManualPrice[]): void {
    const store = readManualPrices();
    for (const { symbol, day, currency, price } of entries) {
        const upper = symbol.trim().toUpperCase();
        const code = currency.trim().toUpperCase();
        if (!upper || !/^[A-Z]{3}$/.test(code) || !DAY_PATTERN.test(day) || !Number.isFinite(price)) {
            throw new Error(`Invalid manual price for ${upper || '?'} on ${day}`);
        }
        setDatedValue(store, code, upper, day, price);
        if (price <= 0) delete store[code][upper][day];
    }
    if (!writeDatedValues(MANUAL_KEY, store)) throw new Error('Manual prices could not be saved');
}

export function manualPriceOn(symbol: string, day: string, currency: string): number | undefined {
    const price = readManualPrices()[currency.toUpperCase()]?.[symbol.toUpperCase()]?.[day];
    return price !== undefined && price > 0 ? price : undefined;
}

const dayMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const dayOfMs = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The close of the day, or the last one at most MAX_GAP_DAYS before. */
function lastClose(closes: Closes | undefined, day: string): { day: string; price: number } | undefined {
    for (let gap = 0; closes && gap <= MAX_GAP_DAYS; gap++) {
        const candidate = dayOfMs(dayMs(day) - gap * DAY_MS);
        const price = closes[candidate];
        if (price !== undefined && price > 0) return { day: candidate, price };
    }
    return undefined;
}

async function fetchYahooCloses(symbol: string, currency: string, fromDay: string, toDay: string): Promise<Closes> {
    const ticker = encodeURIComponent(`${symbol}-${currency}`);
    const period1 = Math.floor((dayMs(fromDay) - MAX_GAP_DAYS * DAY_MS) / 1000);
    const period2 = Math.floor((dayMs(toDay) + DAY_MS) / 1000);
    const response = await fetchYahoo(`/v8/finance/chart/${ticker}`, `period1=${period1}&period2=${period2}&interval=1d`, 8000);
    if (!response?.ok) return {};
    try {
        const json = await response.json() as { chart?: { result?: Array<{ timestamp?: number[]; meta?: { currency?: string }; indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> } };
        const result = json.chart?.result?.[0];
        if (result?.meta?.currency && result.meta.currency.toUpperCase() !== currency) return {};
        const times = result?.timestamp ?? [];
        const closes = result?.indicators?.quote?.[0]?.close ?? [];
        const points: Closes = {};
        times.forEach((time, index) => {
            const close = closes[index];
            if (typeof close === 'number' && close > 0) points[dayOfMs(time * 1000)] = close;
        });
        return points;
    } catch {
        return {};
    }
}

/**
 * Price of a coin at the end of each UTC day, in dollars turned into the tax currency at the reference rate of the day.
 * Only the slices of history that hold an asked day are read. A day without an official rate has no price.
 */
async function fetchClosesById(coinId: string, days: readonly string[], rateOn: RateLookup): Promise<Closes> {
    const closes: Closes = {};
    let waiting = [...new Set(days)].sort();
    while (waiting.length > 0) {
        const from = dayMs(waiting[0]) - MAX_GAP_DAYS * DAY_MS;
        const span = Math.min(MAX_SERIES_POINTS, Math.round((dayMs(waiting[waiting.length - 1]) - from) / DAY_MS) + 1);
        const points = await fetchCoinSeries(coinId, from + DAY_MS - 60_000, span, '1d');
        if (!points) break;
        for (const { timestamp, price } of points) {
            // The price nearest to midnight may be a few minutes past it: it still closes the day before
            const day = dayOfMs(timestamp - DAY_MS / 2);
            const rate = rateOn('USD', day);
            if (rate && !rate.estimated) closes[day] = Number((price * rate.rate).toPrecision(10));
        }
        waiting = waiting.filter(day => dayMs(day) >= from + span * DAY_MS);
    }
    return closes;
}

/** CoinGecko's public API serves the last 365 days, and refuses a request that starts before */
const GECKO_MAX_DAYS = 364;

/** Last price of each UTC day from CoinGecko's public range endpoint, for the days it serves. */
async function fetchGeckoCloses(geckoId: string, currency: string, fromDay: string, toDay: string): Promise<Closes> {
    if (!/^[a-z0-9-]{1,100}$/.test(geckoId)) return {};
    const from = Math.floor(Math.max(dayMs(fromDay) - MAX_GAP_DAYS * DAY_MS, Date.now() - GECKO_MAX_DAYS * DAY_MS) / 1000);
    const to = Math.floor((dayMs(toDay) + DAY_MS) / 1000);
    if (from >= to) return {};
    try {
        const response = await fetch(
            `https://api.coingecko.com/api/v3/coins/${geckoId}/market_chart/range?vs_currency=${currency.toLowerCase()}&from=${from}&to=${to}`,
            { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) },
        );
        if (!response.ok) return {};
        const json = await response.json() as { prices?: unknown };
        const points: Closes = {};
        if (!Array.isArray(json.prices)) return {};
        for (const entry of json.prices) {
            if (!Array.isArray(entry) || typeof entry[0] !== 'number' || typeof entry[1] !== 'number' || !(entry[1] > 0)) continue;
            // Points come in time order: the last one of a day is that day's close
            points[dayOfMs(entry[0])] = entry[1];
        }
        return points;
    } catch {
        return {};
    }
}

export interface CryptoPriceRequest {
    symbol: string;
    day: string;
    /** CoinGecko id of the asset when the instrument knows it */
    coingeckoId?: string;
}

/**
 * Loads the closes needed for these (symbol, day) pairs, from the vault first, then the sources, and returns a lookup; a
 * manual price answers last. Offline, or for an asset no source quotes, the lookup answers undefined and the engine says so.
 */
export async function loadCryptoPrices(
    requests: readonly CryptoPriceRequest[],
    currency: string,
): Promise<{ priceAt: CryptoPriceLookup }> {
    const code = currency.toUpperCase();
    const manual = readManualPrices()[code] ?? {};
    const manualOn = (symbol: string, day: string): number | undefined => {
        const price = manual[symbol]?.[day];
        return price !== undefined && price > 0 ? price : undefined;
    };
    const store = readDatedValues(PRICES_KEY);
    /** Closes read now, the days nobody asked for included, by symbol */
    const read = new Map<string, Closes>();
    // A kept price answers for its own day only: the next day may have a close of its own, not read yet
    const closeOf = (symbol: string, day: string): { day: string; price: number } | undefined => {
        const kept = store[code]?.[symbol]?.[day];
        return kept !== undefined && kept > 0 ? { day, price: kept } : lastClose(read.get(symbol), day);
    };

    // A day priced by hand is not asked again to the sources
    const missingDays = (): Map<string, string[]> => {
        const missing = new Map<string, string[]>();
        for (const { symbol, day } of requests) {
            const upper = symbol.toUpperCase();
            if (closeOf(upper, day) === undefined && manualOn(upper, day) === undefined) missing.set(upper, [...(missing.get(upper) ?? []), day]);
        }
        return missing;
    };
    const add = (symbol: string, closes: Closes): void => { read.set(symbol, { ...read.get(symbol), ...closes }); };
    const span = (days: string[]): [string, string] => {
        const sorted = [...days].sort();
        return [sorted[0], sorted[sorted.length - 1]];
    };
    const coinIds = new Map<string, string>();
    for (const { symbol, coingeckoId } of requests) {
        const upper = symbol.toUpperCase();
        const id = coinIdOf(upper, coingeckoId ?? coinIds.get(upper));
        if (id) coinIds.set(upper, id);
    }

    await Promise.all([...missingDays()].map(async ([symbol, days]) => {
        if (yahooQuotes(symbol, coinIds.get(symbol))) add(symbol, await fetchYahooCloses(symbol, code, ...span(days)));
    }));
    const byId = (): Array<[string, string, string[]]> => [...missingDays()].flatMap(([symbol, days]) => {
        const id = coinIds.get(symbol);
        return id ? [[symbol, id, days] as [string, string, string[]]] : [];
    });
    const asked = byId();
    if (asked.length > 0) {
        const rates = await loadTaxRates(code, ['USD'], { everyDay: true });
        await Promise.all(asked.map(async ([symbol, id, days]) => add(symbol, await fetchClosesById(id, days, rates.lookup))));
        await Promise.all(byId().map(async ([symbol, id, days]) => add(symbol, await fetchGeckoCloses(id, code, ...span(days)))));
    }

    const now = Date.now();
    let changed = false;
    for (const { symbol, day } of requests) {
        const upper = symbol.toUpperCase();
        const close = closeOf(upper, day);
        // The day is not over, or its own close may still come
        const provisional = !close || close.day >= dayOfMs(now) || (close.day !== day && dayMs(day) > now - (MAX_GAP_DAYS + 1) * DAY_MS);
        if (provisional || store[code]?.[upper]?.[day] !== undefined) continue;
        setDatedValue(store, code, upper, day, close.price);
        changed = true;
    }
    if (changed) writeDatedValues(PRICES_KEY, store);

    return { priceAt: (symbol, day) => closeOf(symbol.toUpperCase(), day)?.price ?? manualOn(symbol.toUpperCase(), day) };
}
