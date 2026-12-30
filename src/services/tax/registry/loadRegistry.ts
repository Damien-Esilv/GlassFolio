/**
 * The tax registry the app uses (Epic E55 — TGLA-351): the entries bundled with this version, with the corrections
 * recorded since on this machine (Epic E59 — TGLA-393, rateCorrections.ts).
 *
 * Synchronous, and nothing here reads the network: the app asks the official sources itself (taxRateService.ts), at
 * most once a week, and works the same without them. It depends on no server nor domain of its own.
 */
import FR_2024 from './data/FR-2024.json';
import FR_2025 from './data/FR-2025.json';
import FR_2026 from './data/FR-2026.json';
import UK_2024_25 from './data/UK-2024-25.json';
import UK_2025_26 from './data/UK-2025-26.json';
import UK_2026_27 from './data/UK-2026-27.json';
import { correctedFor, ratesPrint } from './rateCorrections';
import {
    RegistryEntrySchema,
    type FrRegistryEntry,
    type RegistryCountry,
    type RegistryEntry,
    type RegistrySource,
    type UkRegistryEntry,
} from './schema';

const RAW_BUNDLED: readonly unknown[] = [FR_2024, FR_2025, FR_2026, UK_2024_25, UK_2025_26, UK_2026_27];

export type EntryOf<C extends RegistryCountry> = C extends 'FR' ? FrRegistryEntry : UkRegistryEntry;

let bundledCache: RegistryEntry[] | null = null;

const keyOf = (entry: Pick<RegistryEntry, 'countryCode' | 'taxYear'>): string => `${entry.countryCode}:${entry.taxYear}`;

/** The entries shipped with this version, validated once (a test keeps them valid). */
export function getBundledEntries(): RegistryEntry[] {
    if (!bundledCache) bundledCache = RAW_BUNDLED.map(raw => RegistryEntrySchema.parse(raw) as RegistryEntry);
    return bundledCache;
}

type Corrected = { entry: RegistryEntry; applied: number };

/** Corrected entries by country, tax year and year asked, for the corrections in force: built once for each set of them */
let correctedCache: { print: string; entries: Map<string, Corrected> } = { print: '', entries: new Map() };

function corrected(entry: RegistryEntry, taxYear: string): Corrected {
    const print = ratesPrint();
    if (print === '') return { entry, applied: 0 };
    if (correctedCache.print !== print) correctedCache = { print, entries: new Map() };
    const key = `${keyOf(entry)}:${taxYear}`;
    const known = correctedCache.entries.get(key);
    if (known) return known;
    const own = correctedFor(entry, entry.taxYear);
    // A year the app does not know yet: the rules of the last one, then what is already known of it
    const next = taxYear === entry.taxYear ? { entry: own.entry, applied: 0 } : correctedFor(own.entry, taxYear);
    const result = { entry: next.entry, applied: own.applied + next.applied };
    correctedCache.entries.set(key, result);
    return result;
}

/** Every entry, sorted by country then tax year. */
export function getRegistryEntries(): Array<{ entry: RegistryEntry }> {
    return getBundledEntries().map(entry => ({ entry: corrected(entry, entry.taxYear).entry })).sort((a, b) => keyOf(a.entry).localeCompare(keyOf(b.entry)));
}

/** Tax years with an entry, oldest first. */
export function listRegistryTaxYears(country: RegistryCountry): string[] {
    return getRegistryEntries().filter(({ entry }) => entry.countryCode === country).map(({ entry }) => entry.taxYear).sort();
}

/** The entry of exactly this tax year, if the registry has one. */
export function getRegistryEntry<C extends RegistryCountry>(country: C, taxYear: string): EntryOf<C> | undefined {
    const found = getRegistryEntries().find(({ entry }) => entry.countryCode === country && entry.taxYear === taxYear);
    return found?.entry as EntryOf<C> | undefined;
}

/** Boxes of the forms of a tax year, with the figure each one takes. */
export function listRegistryBoxes(country: RegistryCountry, taxYear: string): RegistryEntry['forms'] {
    return resolveRegistryEntry(country, taxYear)?.entry.forms ?? [];
}

/**
 * The entry that applies to a tax year: its own, else the latest one before it (rules carried over, flagged
 * `carriedOver`), else the earliest known one. Undefined only when the country has no entry at all.
 */
export function resolveRegistryEntry<C extends RegistryCountry>(country: C, taxYear: string): { entry: EntryOf<C>; carriedOver: boolean } | undefined {
    const picked = pickBundled(country, taxYear);
    return picked && { entry: corrected(picked, taxYear).entry as EntryOf<C>, carriedOver: picked.taxYear !== taxYear };
}

/** The rules of a tax year, for code that cannot go on without them: every country of the app has an entry. */
export function registryRules<C extends RegistryCountry>(country: C, taxYear: string): EntryOf<C> {
    const resolved = resolveRegistryEntry(country, taxYear);
    if (!resolved) throw new Error(`No ${country} registry entry for ${taxYear}`);
    return resolved.entry;
}

/** What the law says and where to read it, from one source of an entry. */
export function legalSource(entry: RegistryEntry, sourceId: string): { legalRef: string; officialUrl: string } {
    const source = entry.sources.find(({ id }) => id === sourceId);
    return { legalRef: source?.officialReference ?? '', officialUrl: source?.sourceUrl ?? '' };
}

/** The bundled entry a tax year is read from, before any correction. */
export function pickBundled(country: RegistryCountry, taxYear: string): RegistryEntry | undefined {
    const candidates = getBundledEntries().filter(entry => entry.countryCode === country).sort((a, b) => a.taxYear.localeCompare(b.taxYear));
    return candidates.find(entry => entry.taxYear === taxYear) ?? candidates.filter(entry => entry.taxYear < taxYear).at(-1) ?? candidates[0];
}

export interface RegistryInfo {
    countryCode: RegistryCountry;
    taxYear: string;
    /** Tax year of the entry actually used (differs when `carriedOver`) */
    entryTaxYear: string;
    revision: number;
    status: RegistryEntry['status'];
    carriedOver: boolean;
    /** Most recent verification date among the entry's sources */
    lastVerifiedAt: string;
    /** How many of its values were corrected since this version of the app; absent when none */
    corrections?: number;
    sources: RegistrySource[];
}

/** What the badge shows: vintage, revision, where it comes from and when it was last checked. */
export function getRegistryInfo(country: RegistryCountry, taxYear: string): RegistryInfo | undefined {
    const resolved = resolveRegistryEntry(country, taxYear);
    if (!resolved) return undefined;
    const { entry, carriedOver } = resolved;
    const bundled = pickBundled(country, taxYear);
    const applied = bundled ? corrected(bundled, taxYear).applied : 0;
    const lastVerifiedAt = entry.sources.map(source => source.lastVerifiedAt).sort().at(-1) ?? entry.period.start;
    return {
        countryCode: country,
        taxYear,
        entryTaxYear: entry.taxYear,
        revision: entry.revision,
        status: entry.status,
        carriedOver,
        lastVerifiedAt,
        ...(applied > 0 ? { corrections: applied } : {}),
        sources: entry.sources,
    };
}
