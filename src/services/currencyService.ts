/**
 * currencyService.ts
 * 
 * Robust currency exchange rate service fetching live FX rates from Yahoo Finance.
 * 
 * Features:
 * - Direct pair fetch (e.g. USDEUR=X, EURUSD=X, GBPUSD=X) via Yahoo Finance v8 Chart API
 * - Automatic inverse pair resolution if direct ticker fails
 * - Central fallback via SUPPORTED_CURRENCIES static rates
 * - 15-minute localStorage cache (key: 'gf_fx_rates_cache')
 * - Strictly typed & zero hardcoding
 */

import { fetchYahoo } from './market/yahooClient';
import { SUPPORTED_CURRENCIES } from '../utils/currency';
import { appStorage } from './storage/appStorage';

interface FxCache {
  data: Record<string, number>; // e.g. { 'USD_EUR': 0.92, 'EUR_USD': 1.08 }
  fetchedAt: string;            // ISO 8601 timestamp
}

const FX_CACHE_KEY = 'gf_fx_rates_cache';
const FX_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

function readFxCache(): FxCache | null {
  try {
    const raw = appStorage.getItem(FX_CACHE_KEY);
    if (!raw) return null;
    const parsed: FxCache = JSON.parse(raw);
    const age = Date.now() - new Date(parsed.fetchedAt).getTime();
    if (age > FX_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeFxCache(data: Record<string, number>): void {
  try {
    const existing = readFxCache()?.data ?? {};
    const merged = { ...existing, ...data };
    const cache: FxCache = {
      data: merged,
      fetchedAt: new Date().toISOString()
    };
    appStorage.setItem(FX_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Storage limit or disabled
  }
}

/**
 * Fetch a single exchange rate ticker from Yahoo Finance v8 chart API.
 */
async function fetchYahooFxRate(ticker: string): Promise<number | null> {
  try {
    const response = await fetchYahoo(`/v8/finance/chart/${encodeURIComponent(ticker)}`, 'interval=1d&range=1d', 5000);

    if (!response?.ok) return null;

    const json = await response.json();
    const meta = json.chart?.result?.[0]?.meta;
    if (!meta) return null;

    const price = meta.regularMarketPrice ?? meta.chartPreviousClose;
    if (price !== undefined && price > 0) {
      return price;
    }
    return null;
  } catch {
    return null;
  }
}

/** The FX cache as last parsed, so a conversion per position and per render does not parse it again. */
let parsedFx: { raw: string; data: Record<string, number> } | null = null;

/**
 * Last market rate fetched for a pair (direct or inverse), even past the cache's 15 minutes: closer to the truth
 * than the fixed table, which is only the last resort.
 */
function lastKnownRate(fromCurr: string, toCurr: string): number | undefined {
  try {
    const raw = appStorage.getItem(FX_CACHE_KEY);
    if (!raw) return undefined;
    if (parsedFx?.raw !== raw) parsedFx = { raw, data: (JSON.parse(raw) as FxCache).data ?? {} };
    const direct = parsedFx.data[`${fromCurr}_${toCurr}`];
    if (direct > 0) return direct;
    const inverse = parsedFx.data[`${toCurr}_${fromCurr}`];
    return inverse > 0 ? 1 / inverse : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Get fallback exchange rate using USD bridge from SUPPORTED_CURRENCIES.
 */
export function getFallbackExchangeRate(fromCurr: string, toCurr: string): number {
  const fromClean = fromCurr.trim().toUpperCase();
  const toClean = toCurr.trim().toUpperCase();

  if (fromClean === toClean) return 1.0;

  const fromConfig = SUPPORTED_CURRENCIES.find(c => c.code === fromClean);
  const toConfig = SUPPORTED_CURRENCIES.find(c => c.code === toClean);

  const fromUsdRate = fromConfig ? fromConfig.defaultUsdRate : 1.0;
  const toUsdRate = toConfig ? toConfig.defaultUsdRate : 1.0;

  if (fromUsdRate === 0) return 1.0;
  return toUsdRate / fromUsdRate;
}

/** Daily closes of one currency in EUR, oldest first: [YYYY-MM-DD, rate] */
type DailyRates = Array<[string, number]>;

/**
 * Where past rates come from first: market closes (Yahoo), or the ECB's reference rates, the official daily rates a tax
 * return converts with (TGLA-358). Either way the other one answers when the first does not.
 */
export type HistoricalRateSource = 'market' | 'reference';

/** A currency's value in euros at past dates. */
export interface HistoricalRate {
  rate: number;
  /** No rate near that day: the closest earlier one, or today's */
  estimated: boolean;
  /** A market close in place of the reference rate, because the ECB could not be read this time */
  standIn?: true;
}
export type HistoricalRateLookup = (currency: string, date: string) => HistoricalRate | undefined;

interface DailyHistory {
  rates: DailyRates;
  standIn?: true;
}

/** Session cache: history does not change. A failed fetch is retried next time, the ECB a few minutes after it failed */
const historyCache = new Map<string, { history: Promise<DailyHistory>; until: number }>();
const ECB_PAUSE_MS = 5 * 60 * 1000;
/** The ECB's server can take half a minute when it has not prepared the series; the next answer is immediate */
const ECB_TIMEOUTS_MS = [10_000, 20_000];

const ISO_CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));

/** A rate older than this before the requested day is reported as estimated */
const HISTORY_MAX_GAP_DAYS = 7;

async function fetchYahooFxHistory(ticker: string): Promise<DailyRates> {
  try {
    const response = await fetchYahoo(`/v8/finance/chart/${encodeURIComponent(ticker)}`, 'interval=1d&range=max', 8000);
    if (!response?.ok) return [];
    const json = await response.json();
    const result = json.chart?.result?.[0];
    const timestamps: number[] = result?.timestamp ?? [];
    const closes: Array<number | null> = result?.indicators?.quote?.[0]?.close ?? [];
    const rates: DailyRates = [];
    timestamps.forEach((ts, i) => {
      const close = closes[i];
      if (typeof close === 'number' && close > 0) rates.push([new Date(ts * 1000).toISOString().slice(0, 10), close]);
    });
    return rates;
  } catch {
    return [];
  }
}

/**
 * Euro reference rates of the European Central Bank (official, published each working day): first for taxes, the
 * fallback when Yahoo does not answer elsewhere. The ECB quotes units of the currency for one euro; 1 unit is worth
 * 1 / rate euros. Empty for a currency it does not quote, null when it could not be read.
 */
async function fetchEcbFxHistory(currency: string): Promise<DailyRates | null> {
  // Bitcoin and the like are not currencies: the ECB takes twenty seconds to say it does not know them
  if (!ISO_CURRENCIES.has(currency)) return [];
  const url = `https://data-api.ecb.europa.eu/service/data/EXR/D.${currency}.EUR.SP00.A?format=csvdata&detail=dataonly&startPeriod=2000-01-01`;
  for (const timeout of ECB_TIMEOUTS_MS) {
    try {
      const response = await fetch(url, { headers: { Accept: 'text/csv' }, signal: AbortSignal.timeout(timeout) });
      if (response.ok) return parseEcbRates(await response.text());
      if (response.status === 404) return [];
    } catch {
      // Too slow, or no network: asked once more
    }
  }
  return null;
}

function parseEcbRates(csv: string): DailyRates {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const columns = header.split(',');
  const dateAt = columns.indexOf('TIME_PERIOD');
  const valueAt = columns.indexOf('OBS_VALUE');
  if (dateAt < 0 || valueAt < 0) return [];
  const rates: DailyRates = [];
  for (const line of lines) {
    const cells = line.split(',');
    const perEuro = Number(cells[valueAt]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(cells[dateAt] ?? '') && perEuro > 0) rates.push([cells[dateAt], 1 / perEuro]);
  }
  return rates.sort((left, right) => left[0].localeCompare(right[0]));
}

async function readDailyHistory(currency: string, source: HistoricalRateSource): Promise<DailyHistory> {
  const market = (): Promise<DailyRates> => fetchYahooFxHistory(`${currency}EUR=X`);
  if (source === 'market') {
    const rates = await market();
    return { rates: rates.length > 0 ? rates : await fetchEcbFxHistory(currency) ?? [] };
  }
  const reference = await fetchEcbFxHistory(currency);
  if (reference && reference.length > 0) return { rates: reference };
  return { rates: await market(), ...(reference ? {} : { standIn: true }) };
}

function dailyHistoryToEur(currency: string, source: HistoricalRateSource): Promise<DailyHistory> {
  const key = `${source}:${currency}`;
  const cached = historyCache.get(key);
  if (cached && Date.now() < cached.until) return cached.history;
  const entry = { history: readDailyHistory(currency, source), until: Infinity };
  historyCache.set(key, entry);
  void entry.history.then(({ rates, standIn }) => {
    if (rates.length === 0) historyCache.delete(key);
    else if (standIn) entry.until = Date.now() + ECB_PAUSE_MS;
  });
  return entry.history;
}

/** Latest rate on or before `date` (binary search) */
function rateOnOrBefore(rates: DailyRates, date: string): [string, number] | undefined {
  let lo = 0;
  let hi = rates.length - 1;
  let found: [string, number] | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rates[mid][0] <= date) { found = rates[mid]; lo = mid + 1; }
    else hi = mid - 1;
  }
  return found;
}

const daysBetween = (from: string, to: string): number =>
  (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000;

export const currencyService = {
  /**
   * Builds a lookup of the EUR value of each currency at past dates (daily closes, or the ECB's reference rates).
   * Without history for that day, the closest earlier close is used, else today's rate; both are
   * reported as `estimated`. Asked for reference rates, a market close is reported as `standIn` when the ECB is down.
   */
  getHistoricalRatesToEur: async (
    currencies: string[],
    source: HistoricalRateSource = 'market'
  ): Promise<HistoricalRateLookup> => {
    const codes = Array.from(new Set(currencies.map(c => c.trim().toUpperCase()).filter(c => c && c !== 'EUR')));
    const histories = new Map<string, DailyHistory>();
    const current = new Map<string, number>();
    await Promise.all(codes.map(async code => {
      histories.set(code, await dailyHistoryToEur(code, source));
      current.set(code, await currencyService.getExchangeRate(code, 'EUR'));
    }));

    return (currency, date) => {
      const code = currency.trim().toUpperCase();
      if (code === 'EUR') return { rate: 1, estimated: false };
      const history = histories.get(code);
      const point = rateOnOrBefore(history?.rates ?? [], date);
      if (point) return { rate: point[1], estimated: daysBetween(point[0], date) > HISTORY_MAX_GAP_DAYS, ...(history?.standIn ? { standIn: true } : {}) };
      const today = current.get(code);
      return today && today > 0 ? { rate: today, estimated: true } : undefined;
    };
  },

  /**
   * The same daily rates into any currency (Epic E55): 1 unit of a currency in `target` on a day, crossed through the
   * euro reference rates. Estimated, or a stand-in, when either side is.
   */
  getHistoricalRatesTo: async (
    target: string,
    currencies: string[],
    source: HistoricalRateSource = 'market'
  ): Promise<HistoricalRateLookup> => {
    const goal = target.trim().toUpperCase();
    const toEur = await currencyService.getHistoricalRatesToEur([...currencies, goal], source);
    return (currency, date) => {
      const code = currency.trim().toUpperCase();
      if (code === goal) return { rate: 1, estimated: false };
      const from = toEur(code, date);
      const into = toEur(goal, date);
      if (!from || !into || into.rate <= 0) return undefined;
      return { rate: from.rate / into.rate, estimated: from.estimated || into.estimated, ...(from.standIn || into.standIn ? { standIn: true } : {}) };
    };
  },

  /**
   * Get rate to convert 1 unit of `fromCurrency` into `toCurrency`.
   */
  getExchangeRate: async (fromCurrency: string, toCurrency: string): Promise<number> => {
    const fromClean = fromCurrency.trim().toUpperCase();
    const toClean = toCurrency.trim().toUpperCase();

    if (fromClean === toClean) return 1.0;

    const pairKey = `${fromClean}_${toClean}`;
    const cache = readFxCache();

    if (cache?.data?.[pairKey]) {
      return cache.data[pairKey];
    }

    // Try direct Yahoo FX pair ticker (e.g. USDEUR=X)
    const directTicker = `${fromClean}${toClean}=X`;
    let rate = await fetchYahooFxRate(directTicker);

    // If direct ticker failed, try inverse pair (e.g. EURUSD=X)
    if (rate === null) {
      const inverseTicker = `${toClean}${fromClean}=X`;
      const inverseRate = await fetchYahooFxRate(inverseTicker);
      if (inverseRate !== null && inverseRate > 0) {
        rate = 1 / inverseRate;
      }
    }

    // Market unreachable: the last market rate, else the fixed table. Neither is cached as a market rate, so
    // the fixed table never hides a real rate and the next call tries the market again.
    if (rate === null) {
      return lastKnownRate(fromClean, toClean) ?? getFallbackExchangeRate(fromClean, toClean);
    }

    writeFxCache({ [pairKey]: rate });
    return rate;
  },

  /**
   * Batch fetch exchange rates for multiple source currencies to a target currency.
   */
  getExchangeRates: async (fromCurrencies: string[], targetCurrency: string): Promise<Record<string, number>> => {
    const targetClean = targetCurrency.trim().toUpperCase();
    const uniqueCurrencies = Array.from(new Set(fromCurrencies.map(c => c.trim().toUpperCase())));
    const rates: Record<string, number> = {};

    await Promise.all(
      uniqueCurrencies.map(async (fromCurr) => {
        if (fromCurr === targetClean) {
          rates[fromCurr] = 1.0;
        } else {
          rates[fromCurr] = await currencyService.getExchangeRate(fromCurr, targetClean);
        }
      })
    );

    return rates;
  },

  /**
   * Convert an amount from `fromCurrency` to `toCurrency` using provided rates table or fallback.
   */
  convertAmount: (
    amount: number,
    fromCurrency: string,
    toCurrency: string,
    rates?: Record<string, number>
  ): number => {
    const fromClean = fromCurrency.trim().toUpperCase();
    const toClean = toCurrency.trim().toUpperCase();

    if (fromClean === toClean || amount === 0) return amount;

    // Check provided rates table (where key is `fromCurrency`)
    if (rates && rates[fromClean] !== undefined) {
      return amount * rates[fromClean];
    }

    // Otherwise the last market rate fetched for this pair (loaded with the positions), then the fixed table
    return amount * (lastKnownRate(fromClean, toClean) ?? getFallbackExchangeRate(fromClean, toClean));
  }
};

/** Nothing the user waits for (an import, a list) waits longer than this for the rates: the last ones known then serve. */
const MAX_WAIT_MS = 8_000;

/** Daily rates of some currencies in another one, or undefined when they cannot be had in time. */
export async function ratesTo(target: string, currencies: string[]): Promise<HistoricalRateLookup | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), MAX_WAIT_MS); });
  try {
    return await Promise.race([currencyService.getHistoricalRatesTo(target, currencies), tooLong]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
