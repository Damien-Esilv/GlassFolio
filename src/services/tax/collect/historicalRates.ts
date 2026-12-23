/**
 * Exchange rates of each operation's day, for the tax computation (Epic E55 — TGLA-358, TGLA-368): the ECB's reference
 * rates into the tax currency (crossed through the euro for GBP), Yahoo's closes when the ECB does not quote the
 * currency. Every official rate a report used is kept for good in the vault (`glassfolio_tax_fx`): a past report gives the
 * same result later, and without the network. Used but never kept: an estimated rate (no close near that day), and a
 * market close that stands in for the ECB's rate while its server is down.
 */
import { currencyService, type HistoricalRateLookup } from '../../currencyService';
import { readDatedValues, setDatedValue, writeDatedValues } from './datedValues';

/** tax currency → currency → day → units of the tax currency for one unit */
const RATES_KEY = 'glassfolio_tax_fx';

export type RateLookup = HistoricalRateLookup;

export interface TaxRates {
    lookup: RateLookup;
    /** Keeps for good the official rates this computation used */
    keep: () => void;
}

export async function loadTaxRates(target: string, currencies: string[]): Promise<TaxRates> {
    const goal = target.toUpperCase();
    const live = await currencyService.getHistoricalRatesTo(goal, currencies, 'reference');
    const store = readDatedValues(RATES_KEY);
    const used = new Map<string, { currency: string; day: string; rate: number }>();
    return {
        lookup: (currency, date) => {
            const code = currency.trim().toUpperCase();
            if (code === goal) return { rate: 1, estimated: false };
            const day = date.slice(0, 10);
            const kept = store[goal]?.[code]?.[day];
            if (kept !== undefined && kept > 0) return { rate: kept, estimated: false };
            const found = live(code, day);
            if (found && !found.estimated && !found.standIn && found.rate > 0) used.set(`${code}:${day}`, { currency: code, day, rate: found.rate });
            return found;
        },
        keep: () => {
            if (used.size === 0) return;
            for (const { currency, day, rate } of used.values()) setDatedValue(store, goal, currency, day, rate);
            used.clear();
            writeDatedValues(RATES_KEY, store);
        },
    };
}
