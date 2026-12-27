/**
 * Lists of a tax year's records kept encrypted under one key (Epic E58): documents read, let properties. A record that
 * no longer has the expected shape is left out rather than breaking the page.
 */
import { isRealUserVaultActive } from '../db';
import { appStorage } from '../storage/appStorage';

export interface YearRecord {
    id: string;
    jurisdiction: string;
    taxYear: string;
}

/** `demo`: what the demo vault shows until something is written; never in a user's own vault. */
export function yearStore<T extends YearRecord>(key: string, isValid: (value: T) => boolean, demo?: () => T[]) {
    const read = (): T[] => {
        const raw = appStorage.getItem(key);
        if (!raw) return demo && !isRealUserVaultActive() ? demo() : [];
        try {
            const parsed = JSON.parse(raw) as { items?: T[] };
            return Array.isArray(parsed.items)
                ? parsed.items.filter(item => Boolean(item) && typeof item.id === 'string' && typeof item.jurisdiction === 'string' && typeof item.taxYear === 'string' && isValid(item))
                : [];
        } catch {
            return [];
        }
    };
    const write = (items: readonly T[]): void => appStorage.setItem(key, JSON.stringify({ version: 1, items }));
    return {
        read,
        ofYear: (jurisdiction: string, taxYear: string): T[] => read().filter(item => item.jurisdiction === jurisdiction && item.taxYear === taxYear),
        /** Adds a record, or replaces the ones it stands for */
        put: (item: T, replaces: (other: T) => boolean = () => false): void => write([...read().filter(other => other.id !== item.id && !replaces(other)), item]),
        remove: (id: string): boolean => {
            const items = read();
            const kept = items.filter(item => item.id !== id);
            if (kept.length === items.length) return false;
            write(kept);
            return true;
        },
    };
}

/** Amounts by name, positive and in cents; null when one of them is not a number. */
export function cleanAmounts(amounts: Readonly<Record<string, number>>): Record<string, number> | null {
    const clean: Record<string, number> = {};
    for (const [name, amount] of Object.entries(amounts)) {
        if (!Number.isFinite(amount) || amount < 0) return null;
        clean[name] = Math.round(amount * 100) / 100;
    }
    return clean;
}
