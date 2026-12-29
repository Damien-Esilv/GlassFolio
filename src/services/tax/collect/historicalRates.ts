/**
 * Exchange rates of each operation's day, for the tax computation (Epic E55 — TGLA-358, TGLA-368): the ECB's reference
 * rates into the tax currency (crossed through the euro for GBP), Yahoo's closes when the ECB does not quote the
 * currency. Every official rate a report used is kept for good in the vault (`glassfolio_tax_fx`): a past report gives the
 * same result later, and without the network. Used but never kept: an estimated rate (no close near that day), and a
 * market close that stands in for the ECB's rate while its server is down.
 *
 * The ECB's server can take twenty seconds to answer, so it is asked only for what the vault does not hold. The demo
 * account, whose journal changes every day, uses the market closes, which answer at once.
 */
import { isRealUserVaultActive } from '../../db';
import { currencyService, type HistoricalRateLookup } from '../../currencyService';
import { readDatedValues, setDatedValue, writeDatedValues } from './datedValues';

/** tax currency → currency → day → units of the tax currency for one unit */
const RATES_KEY = 'glassfolio_tax_fx';

export type RateLookup = HistoricalRateLookup;

export interface TaxRates {
    lookup: RateLookup;
    /** Reads the history when a rate asked for since then is not kept; true when the computation must run again */
    fetchMissing: () => Promise<boolean>;
    /** Keeps for good the official rates this computation used */
    keep: () => void;
}

/** `everyDay`: the whole history is needed at once, whatever the vault holds. */
export async function loadTaxRates(target: string, currencies: string[], { everyDay = false }: { everyDay?: boolean } = {}): Promise<TaxRates> {
    const goal = target.toUpperCase();
    const official = isRealUserVaultActive();
    const store = official ? readDatedValues(RATES_KEY) : {};
    const read = (): Promise<RateLookup> => currencyService.getHistoricalRatesTo(goal, currencies, official ? 'reference' : 'market');
    const codes = currencies.map(currency => currency.trim().toUpperCase()).filter(code => code && code !== goal);
    let live = !everyDay && codes.every(code => store[goal]?.[code]) ? null : await read();
    let missing = false;
    const used = new Map<string, { currency: string; day: string; rate: number }>();
    return {
        lookup: (currency, date) => {
            const code = currency.trim().toUpperCase();
            if (code === goal) return { rate: 1, estimated: false };
            const day = date.slice(0, 10);
            const kept = store[goal]?.[code]?.[day];
            if (kept !== undefined && kept > 0) return { rate: kept, estimated: false };
            if (!live) {
                missing = true;
                return undefined;
            }
            const found = live(code, day);
            if (official && found && !found.estimated && !found.standIn && found.rate > 0) used.set(`${code}:${day}`, { currency: code, day, rate: found.rate });
            return found;
        },
        fetchMissing: async () => {
            if (live || !missing) return false;
            live = await read();
            return true;
        },
        keep: () => {
            if (used.size === 0) return;
            for (const { currency, day, rate } of used.values()) setDatedValue(store, goal, currency, day, rate);
            used.clear();
            writeDatedValues(RATES_KEY, store);
        },
    };
}
