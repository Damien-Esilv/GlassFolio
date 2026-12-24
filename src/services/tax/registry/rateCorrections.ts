/**
 * Corrections laid over the bundled rates (Epic E59 — TGLA-393): what the official sources changed since this version
 * of the app, and what the user corrected by hand. Read here, applied by loadRegistry.ts, written by taxRateService.ts.
 *
 * The bundled files never change: a correction names the value it replaces, its source and the day it was recorded, and
 * can always be undone. One that no longer makes a valid registry entry is left out, never half applied.
 */
import { appStorage } from '../../storage/appStorage';
import { OPENFISCA_PARAMETER_URL } from './sources/openfisca.mjs';
import { listParams, RegistryEntrySchema, type RegistryCountry, type RegistryEntry, type RegistryParam, type RegistrySource } from './schema';

export const TAX_RATES_STORAGE_KEY = 'glassfolio_tax_rates';

/** What a rate is worth: a number, a scale, or amounts and rates by date (a ratio is never corrected) */
export type RateValue = Exclude<RegistryParam, { kind: 'ratio' }>['value'];

export interface RateChange {
    id: string;
    jurisdiction: RegistryCountry;
    taxYear: string;
    /** Dotted path of the value in the registry entry: `pfu.incomeTax` */
    path: string;
    /** Found at an official source, or written by the user */
    origin: 'official' | 'manual';
    /** `proposed` waits for the user; `dismissed` was undone or refused, and is not asked again */
    state: 'applied' | 'proposed' | 'dismissed';
    /** Absent when the source only says that the figure changed (GOV.UK writes prose) */
    value?: RateValue;
    previous: RateValue;
    sourceUrl: string;
    /** Day the official value dates from; for a GOV.UK page, its last update */
    effectiveFrom?: string;
    recordedAt: string;
}

export interface RateCheckRecord {
    /** Last time a source answered */
    checkedAt?: string;
    attemptedAt: string;
    reachable: boolean;
}

export interface StoredRates {
    items: RateChange[];
    checks: Partial<Record<RegistryCountry, RateCheckRecord>>;
    /** False once the user turned the weekly check off */
    automatic: boolean;
}

const EMPTY: StoredRates = { items: [], checks: {}, automatic: true };

const isChange = (item: unknown): item is RateChange => {
    const change = item as Partial<RateChange> | null;
    return Boolean(change) && [change?.id, change?.jurisdiction, change?.taxYear, change?.path, change?.origin, change?.state, change?.sourceUrl, change?.recordedAt].every(value => typeof value === 'string');
};

let memo: { raw: string | null; stored: StoredRates } = { raw: null, stored: EMPTY };
/** Set for the time of one calculation: what the rates would be with other corrections */
let supposed: readonly RateChange[] | null = null;

/** What is stored; read once for each version of the data. Nothing while the vault is locked. */
export function readRates(): StoredRates {
    const raw = appStorage.getItem(TAX_RATES_STORAGE_KEY);
    if (raw === memo.raw) return memo.stored;
    let stored = EMPTY;
    try {
        const parsed = JSON.parse(raw ?? '{}') as Partial<StoredRates>;
        stored = { items: Array.isArray(parsed.items) ? parsed.items.filter(isChange) : [], checks: parsed.checks ?? {}, automatic: parsed.automatic !== false };
    } catch {
        // Damaged: the bundled rates apply
    }
    memo = { raw, stored };
    return stored;
}

const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach(listener => listener());

export function writeRates(change: Partial<StoredRates>): void {
    appStorage.setItem(TAX_RATES_STORAGE_KEY, JSON.stringify({ version: 1, ...readRates(), ...change }));
    emit();
}

/** Calls `listener` when a correction changes, here or in another tab. */
export function subscribeRates(listener: () => void): () => void {
    listeners.add(listener);
    const off = appStorage.subscribeExternalData(keys => { if (keys.includes(TAX_RATES_STORAGE_KEY)) listener(); });
    return () => {
        listeners.delete(listener);
        off();
    };
}

/** The corrections in force: the official ones first, so that what the user wrote wins. */
export const appliedChanges = (): readonly RateChange[] =>
    supposed ?? readRates().items.filter(({ state, value }) => state === 'applied' && value !== undefined).sort((a, b) => Number(a.origin === 'manual') - Number(b.origin === 'manual'));

/** Changes whenever the corrections in force do: a result computed with others is stale. */
export const ratesPrint = (): string => appliedChanges().map(({ id, value }) => `${id}=${JSON.stringify(value)}`).join(';');

/** Runs a calculation as if these corrections were the ones in force. Synchronous: nothing else can read them meanwhile. */
export function supposing<T>(changes: readonly RateChange[], run: () => T): T {
    const before = supposed;
    supposed = changes;
    try {
        return run();
    } finally {
        supposed = before;
    }
}

const sourceOf = ({ origin, path, sourceUrl, effectiveFrom, recordedAt }: RateChange): RegistrySource => {
    const { hostname, pathname } = new URL(sourceUrl);
    const isOpenFisca = origin === 'official' && sourceUrl.startsWith(OPENFISCA_PARAMETER_URL);
    return {
        id: `${origin}-${path.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        sourceName: isOpenFisca ? 'OpenFisca France' : hostname.replace(/^www\./, ''),
        sourceUrl,
        officialReference: decodeURIComponent(pathname.split('/').filter(Boolean).at(-1) ?? hostname),
        effectiveFrom: effectiveFrom?.slice(0, 10) ?? recordedAt.slice(0, 10),
        lastVerifiedAt: recordedAt.slice(0, 10),
        retrievedVia: isOpenFisca ? 'openfisca' : 'manual',
    };
};

/** Amounts by date for a year the app does not know yet: a single one applies from the start of the entry it is laid over. */
const anchored = (value: RateValue, start: string, end: string): RateValue => {
    const [only, ...others] = Array.isArray(value) ? value : [];
    return only && others.length === 0 && typeof only.from === 'string' && only.from > end ? [{ ...only, from: start }] as RateValue : value;
};

/** The entry with one value replaced and its source named, or null when that does not make a valid entry. */
export function correctEntry<E extends RegistryEntry>(entry: E, change: RateChange): E | null {
    const found = listParams(entry.params).find(({ path }) => path === change.path);
    if (!found || found.param.kind === 'ratio' || change.value === undefined) return null;
    try {
        const source = sourceOf(change);
        const params = structuredClone(entry.params) as unknown as Record<string, unknown>;
        const keys = change.path.split('.');
        const last = keys.pop() ?? '';
        const parent = keys.reduce((node, key) => node[key] as Record<string, unknown>, params);
        parent[last] = { ...found.param, value: anchored(change.value, entry.period.start, entry.period.end), sourceId: source.id };
        const corrected = RegistryEntrySchema.safeParse({ ...entry, params, sources: [...entry.sources.filter(({ id }) => id !== source.id), source] });
        return corrected.success ? corrected.data as E : null;
    } catch {
        return null;
    }
}

/** An entry with the corrections in force for a tax year; how many were applied. */
export function correctedFor<E extends RegistryEntry>(entry: E, taxYear: string): { entry: E; applied: number } {
    let corrected = entry;
    const paths = new Set<string>();
    for (const change of appliedChanges()) {
        if (change.jurisdiction !== entry.countryCode || change.taxYear !== taxYear) continue;
        const next = correctEntry(corrected, change);
        if (!next) continue;
        corrected = next;
        paths.add(change.path);
    }
    return { entry: corrected, applied: paths.size };
}
