/**
 * Lists of records kept encrypted under one key (Epic E58): documents read, let properties, estates. A record that no
 * longer has the expected shape is left out rather than breaking the page.
 */
import { isRealUserVaultActive } from '../db';
import { appStorage } from '../storage/appStorage';

export interface CountryRecord {
    id: string;
    jurisdiction: string;
}

export interface YearRecord extends CountryRecord {
    taxYear: string;
}

/** `demo`: what the demo vault shows until something is written; never in a user's own vault. */
export function recordStore<T extends CountryRecord>(key: string, isValid: (value: T) => boolean, demo?: () => T[] | undefined) {
    const read = (): T[] => {
        const raw = appStorage.getItem(key);
        if (!raw) return (isRealUserVaultActive() ? undefined : demo?.()) ?? [];
        try {
            const parsed = JSON.parse(raw) as { items?: T[] };
            return Array.isArray(parsed.items)
                ? parsed.items.filter(item => Boolean(item) && typeof item.id === 'string' && typeof item.jurisdiction === 'string' && isValid(item))
                : [];
        } catch {
            return [];
        }
    };
    const write = (items: readonly T[]): void => appStorage.setItem(key, JSON.stringify({ version: 1, items }));
    return {
        read,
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

/** Records of a tax year. */
export function yearStore<T extends YearRecord>(key: string, isValid: (value: T) => boolean, demo?: () => T[] | undefined) {
    const store = recordStore<T>(key, item => typeof item.taxYear === 'string' && isValid(item), demo);
    return { ...store, ofYear: (jurisdiction: string, taxYear: string): T[] => store.read().filter(item => item.jurisdiction === jurisdiction && item.taxYear === taxYear) };
}
