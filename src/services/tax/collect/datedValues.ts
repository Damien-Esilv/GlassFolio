/**
 * Dated values the tax computation keeps for good (Epic E55 — TGLA-358, TGLA-368): closes, prices typed by hand,
 * exchange rates. One vault record each, whatever the number of years and currencies: online, a vault takes 64 records.
 */
import { appStorage } from '../../storage/appStorage';

/** tax currency → asset or currency → day (YYYY-MM-DD) → value */
export type DatedValues = Record<string, Record<string, Record<string, number>>>;

export function readDatedValues(key: string): DatedValues {
    try {
        const raw = appStorage.getItem(key);
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as DatedValues : {};
    } catch {
        return {};
    }
}

export function setDatedValue(values: DatedValues, currency: string, name: string, day: string, value: number): void {
    const byName = (values[currency] ??= {});
    (byName[name] ??= {})[day] = value;
}

/** False when the storage is full or locked: the values are read again next time. */
export function writeDatedValues(key: string, values: DatedValues): boolean {
    try {
        appStorage.setItem(key, JSON.stringify(values));
        return true;
    } catch {
        return false;
    }
}
