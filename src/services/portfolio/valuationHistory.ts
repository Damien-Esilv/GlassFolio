/**
 * Dated valuation history of the assets not priced by the market (Epic E34, TGLA-276).
 *
 * Each asset (Instrument) keeps a list of dated values of one unit: typed by the user, estimated
 * automatically or confirmed ("keep the value"). The current value of an asset is its latest point at
 * the date shown; a curve goes in a straight line from one point to the next, flat after the last one,
 * never with invented noise. One value per asset and per day: a second entry on the same day replaces it.
 *
 * It replaces the symbol-keyed `glassfolio_manual_price_history`: its prices move to the asset of the
 * same symbol the first time the history is read (a symbol with no asset yet stays there until one appears).
 */

import type { Instrument, ValuationOrigin, ValuationPoint } from '../../types';
import { db, delay } from '../db';
import { appStorage } from '../storage/appStorage';
import { LEGACY_MANUAL_PRICE_HISTORY_KEY, MANUAL_PRICE_HISTORY_KEY } from '../storage/storageKeys';

export const VALUATION_ORIGINS: readonly ValuationOrigin[] = ['entry', 'estimate', 'confirmed'];

export type ValuationErrorCode =
    | 'instrument_not_found'
    | 'invalid_date'
    | 'future_date'
    | 'invalid_value'
    | 'invalid_currency'
    | 'invalid_origin'
    | 'date_taken'
    | 'not_found';

export class ValuationError extends Error {
    constructor(public readonly code: ValuationErrorCode) {
        super(code);
        this.name = 'ValuationError';
    }
}

export interface ValuationInput {
    instrumentId: string;
    /** Day the value applies to (YYYY-MM-DD or an ISO 8601 time); today when absent */
    date?: string;
    /** Value of one unit */
    value: number;
    /** ISO 4217 code; the asset's currency when absent */
    currency?: string;
    origin?: ValuationOrigin;
    note?: string;
}

export type ValuationPatch = Partial<Pick<ValuationPoint, 'date' | 'value' | 'currency' | 'note'>>;

/** One known value on the time axis, for a curve. */
export interface ValuationAnchor {
    time: number;
    value: number;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_VALUE = 1e15;
const MAX_NOTE_LENGTH = 500;

const pad = (n: number): string => String(n).padStart(2, '0');

/** A local day (YYYY-MM-DD). */
export const localDay = (date: Date = new Date()): string =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Local midnight of a day (YYYY-MM-DD) in ms; NaN when it is not a real day. */
export function dayTime(day: string): number {
    if (!DAY_PATTERN.test(day)) return NaN;
    const [year, month, dayOfMonth] = day.split('-').map(Number);
    const date = new Date(year, month - 1, dayOfMonth);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === dayOfMonth ? date.getTime() : NaN;
}

/** The local day of a YYYY-MM-DD day or of a full ISO 8601 time; null when unreadable. */
export function toDay(value: string): string | null {
    const trimmed = value.trim();
    if (DAY_PATTERN.test(trimmed)) return Number.isNaN(dayTime(trimmed)) ? null : trimmed;
    const time = Date.parse(trimmed);
    return Number.isNaN(time) ? null : localDay(new Date(time));
}

const byDate = (a: ValuationPoint, b: ValuationPoint): number =>
    a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);

const newId = (): string =>
    `val-${typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`;

// ---------------------------------------------------------------------------
// Migration of the symbol-keyed manual prices
// ---------------------------------------------------------------------------

interface LegacyPricePoint {
    date: string;
    price: number;
}

/** What the last migration attempt saw: it runs again only once the legacy prices or the assets change. */
let lastMigrationAttempt: string | null = null;

function readLegacyPrices(): { raw: string; map: Record<string, LegacyPricePoint[]> } | null {
    try {
        const raw = appStorage.getItem(MANUAL_PRICE_HISTORY_KEY) ?? appStorage.getBacking().getItem(LEGACY_MANUAL_PRICE_HISTORY_KEY);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { raw, map: {} };
        return { raw, map: parsed as Record<string, LegacyPricePoint[]> };
    } catch {
        return null;
    }
}

const isLegacyPoint = (point: unknown): point is LegacyPricePoint => {
    if (!point || typeof point !== 'object') return false;
    const candidate = point as Partial<LegacyPricePoint>;
    return typeof candidate.date === 'string' && toDay(candidate.date) !== null
        && typeof candidate.price === 'number' && Number.isFinite(candidate.price) && candidate.price > 0;
};

/**
 * Moves the prices of `glassfolio_manual_price_history` (by symbol) to the valuation history of the
 * assets with that symbol, one point per day (the last price typed that day). A symbol with no asset
 * yet stays in the old record; the old record goes once it is empty. Returns how many points were added.
 */
export function migrateLegacyManualPrices(): number {
    const legacy = readLegacyPrices();
    if (!legacy) return 0;

    const bySymbol = new Map<string, Instrument[]>();
    for (const instrument of db.getInstruments()) {
        const symbol = instrument.marketIdentifier.symbol.trim().toUpperCase();
        if (symbol) bySymbol.set(symbol, [...(bySymbol.get(symbol) ?? []), instrument]);
    }

    const points = db.getValuationPoints();
    const left: Record<string, LegacyPricePoint[]> = {};
    let added = 0;
    for (const [symbol, list] of Object.entries(legacy.map)) {
        const valid = (Array.isArray(list) ? list : []).filter(isLegacyPoint);
        if (valid.length === 0) continue;
        const owners = bySymbol.get(symbol.trim().toUpperCase());
        if (!owners) {
            left[symbol] = valid;
            continue;
        }
        // The last price typed on each day
        const lastOfDay = new Map<string, LegacyPricePoint>();
        for (const point of valid) {
            const day = toDay(point.date) as string;
            const kept = lastOfDay.get(day);
            if (!kept || Date.parse(point.date) >= Date.parse(kept.date)) lastOfDay.set(day, point);
        }
        for (const instrument of owners) {
            for (const [day, point] of lastOfDay) {
                if (points.some(existing => existing.instrumentId === instrument.id && existing.date === day)) continue;
                const created = Number.isNaN(Date.parse(point.date)) ? new Date().toISOString() : new Date(Date.parse(point.date)).toISOString();
                points.push({
                    id: newId(),
                    instrumentId: instrument.id,
                    date: day,
                    value: point.price,
                    // Typed in the asset's own currency
                    currency: (instrument.denominationCurrency || 'EUR').toUpperCase(),
                    origin: 'entry',
                    createdAt: created,
                });
                added++;
            }
        }
    }

    if (added > 0) db.saveValuationPoints(points);
    if (Object.keys(left).length === 0) {
        appStorage.removeItem(MANUAL_PRICE_HISTORY_KEY);
    } else if (JSON.stringify(left) !== legacy.raw) {
        appStorage.setItem(MANUAL_PRICE_HISTORY_KEY, JSON.stringify(left));
    }
    appStorage.getBacking().removeItem(LEGACY_MANUAL_PRICE_HISTORY_KEY);
    return added;
}

function ensureMigrated(): void {
    let raw: string | null;
    try {
        raw = appStorage.getItem(MANUAL_PRICE_HISTORY_KEY) ?? appStorage.getBacking().getItem(LEGACY_MANUAL_PRICE_HISTORY_KEY);
    } catch {
        return;
    }
    if (!raw) return;
    const attempt = `${db.getInstruments().length}|${raw}`;
    if (attempt === lastMigrationAttempt) return;
    lastMigrationAttempt = attempt;
    migrateLegacyManualPrices();
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Every valuation point, or those of one asset, oldest first. */
export function getValuationPoints(instrumentId?: string): ValuationPoint[] {
    ensureMigrated();
    const all = db.getValuationPoints();
    return (instrumentId ? all.filter(point => point.instrumentId === instrumentId) : all).sort(byDate);
}

/** The valuation points of every asset, oldest first, by asset id. */
export function groupValuationPoints(): Map<string, ValuationPoint[]> {
    const groups = new Map<string, ValuationPoint[]>();
    for (const point of getValuationPoints()) {
        groups.set(point.instrumentId, [...(groups.get(point.instrumentId) ?? []), point]);
    }
    return groups;
}

/** The latest point on or before `atTime` (default: now), from points sorted oldest first. */
export function latestValuation(points: ValuationPoint[], atTime: number = Date.now()): ValuationPoint | undefined {
    let latest: ValuationPoint | undefined;
    for (const point of points) {
        const time = dayTime(point.date);
        if (Number.isNaN(time) || time > atTime) continue;
        if (!latest || byDate(latest, point) <= 0) latest = point;
    }
    return latest;
}

/** Value on a curve going straight from one anchor to the next, flat before the first and after the last. */
export function valueOnCurve(anchors: ValuationAnchor[], time: number): number | null {
    if (anchors.length === 0) return null;
    if (time <= anchors[0].time) return anchors[0].value;
    const last = anchors[anchors.length - 1];
    if (time >= last.time) return last.value;
    let lo = 0;
    let hi = anchors.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (anchors[mid].time <= time) lo = mid;
        else hi = mid;
    }
    const a = anchors[lo];
    const b = anchors[hi];
    if (b.time === a.time) return b.value;
    return a.value + (b.value - a.value) * ((time - a.time) / (b.time - a.time));
}

/**
 * The anchors of an asset's curve: its points (converted by `convert`, oldest first, one per day), with
 * the purchase (`start`) before the first point and today's value (`end`) after the last when given.
 */
export function valuationAnchors(
    points: ValuationPoint[],
    convert: (point: ValuationPoint) => number,
    options: { start?: ValuationAnchor; end?: ValuationAnchor } = {}
): ValuationAnchor[] {
    const anchors: ValuationAnchor[] = [];
    for (const point of points) {
        const time = dayTime(point.date);
        const value = convert(point);
        if (Number.isNaN(time) || !Number.isFinite(value)) continue;
        if (anchors.length > 0 && anchors[anchors.length - 1].time === time) anchors[anchors.length - 1] = { time, value };
        else anchors.push({ time, value });
    }
    const { start, end } = options;
    if (start && Number.isFinite(start.value) && start.value > 0 && (anchors.length === 0 || start.time < anchors[0].time)) {
        anchors.unshift(start);
    }
    if (end && Number.isFinite(end.value) && end.value > 0 && (anchors.length === 0 || end.time > anchors[anchors.length - 1].time)) {
        anchors.push(end);
    }
    return anchors;
}

/** `count` evenly spaced values of a curve from `startTime` to `endTime`. */
export function sampleCurve(anchors: ValuationAnchor[], startTime: number, endTime: number, count: number): Array<{ timestamp: number; price: number }> {
    if (anchors.length === 0 || count < 1) return [];
    const steps = Math.max(1, count - 1);
    const span = Math.max(0, endTime - startTime);
    return Array.from({ length: count }, (_, i) => {
        const timestamp = count === 1 ? endTime : startTime + (span * i) / steps;
        const value = valueOnCurve(anchors, timestamp) ?? 0;
        return { timestamp: Math.round(timestamp), price: Math.round(value * 100) / 100 };
    });
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

const cleanCurrency = (currency: string | undefined, instrument: Instrument): string => {
    const code = (currency ?? instrument.denominationCurrency ?? 'EUR').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) throw new ValuationError('invalid_currency');
    return code;
};

const cleanDay = (date: string | undefined): string => {
    const day = date === undefined || date.trim() === '' ? localDay() : toDay(date);
    if (!day) throw new ValuationError('invalid_date');
    if (day > localDay()) throw new ValuationError('future_date');
    return day;
};

const cleanValue = (value: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_VALUE) throw new ValuationError('invalid_value');
    return value;
};

const cleanNote = (note: string | undefined): string | undefined => {
    const trimmed = note?.trim();
    return trimmed ? trimmed.slice(0, MAX_NOTE_LENGTH) : undefined;
};

/**
 * Records the value of one unit of an asset on a day (today by default). A point already on that day
 * is replaced. Throws a ValuationError when the asset, the day, the value or the currency is not valid.
 */
export function recordValuation(input: ValuationInput): ValuationPoint {
    const instrument = db.getInstrumentById(input.instrumentId);
    if (!instrument) throw new ValuationError('instrument_not_found');
    const origin = input.origin ?? 'entry';
    if (!VALUATION_ORIGINS.includes(origin)) throw new ValuationError('invalid_origin');
    const date = cleanDay(input.date);
    const value = cleanValue(input.value);
    const currency = cleanCurrency(input.currency, instrument);
    const note = cleanNote(input.note);

    ensureMigrated();
    const all = db.getValuationPoints();
    const now = new Date().toISOString();
    const existing = all.find(point => point.instrumentId === instrument.id && point.date === date);
    // A new entry on the same day replaces the value and its note
    const point: ValuationPoint = existing
        ? { ...existing, value, currency, origin, updatedAt: now }
        : { id: newId(), instrumentId: instrument.id, date, value, currency, origin, createdAt: now };
    delete point.note;
    if (note !== undefined) point.note = note;
    db.saveValuationPoints(existing ? all.map(item => (item.id === existing.id ? point : item)) : [...all, point]);
    return point;
}

/** Changes the day, value, currency or note of a point. Another point on the new day is refused. */
export function updateValuation(id: string, patch: ValuationPatch): ValuationPoint {
    ensureMigrated();
    const all = db.getValuationPoints();
    const current = all.find(point => point.id === id);
    if (!current) throw new ValuationError('not_found');
    const instrument = db.getInstrumentById(current.instrumentId);
    if (!instrument) throw new ValuationError('instrument_not_found');

    const date = patch.date !== undefined ? cleanDay(patch.date) : current.date;
    if (date !== current.date && all.some(point => point.id !== id && point.instrumentId === current.instrumentId && point.date === date)) {
        throw new ValuationError('date_taken');
    }
    const next: ValuationPoint = {
        ...current,
        date,
        value: patch.value !== undefined ? cleanValue(patch.value) : current.value,
        currency: patch.currency !== undefined ? cleanCurrency(patch.currency, instrument) : current.currency,
        // A value changed by hand is an entry, not an estimate any more
        origin: patch.value !== undefined && patch.value !== current.value ? 'entry' : current.origin,
        updatedAt: new Date().toISOString(),
    };
    if (patch.note !== undefined) {
        const note = cleanNote(patch.note);
        if (note === undefined) delete next.note;
        else next.note = note;
    }
    db.saveValuationPoints(all.map(point => (point.id === id ? next : point)));
    return next;
}

/** Deletes a point. */
export function deleteValuation(id: string): ValuationPoint {
    ensureMigrated();
    const all = db.getValuationPoints();
    const current = all.find(point => point.id === id);
    if (!current) throw new ValuationError('not_found');
    db.saveValuationPoints(all.filter(point => point.id !== id));
    return current;
}

/**
 * "Keep the value": records the asset's latest value again on `date` (today by default), so its age starts
 * over. A point already on that day is kept as it is. Throws `not_found` when the asset has no value yet.
 */
export function confirmValuation(instrumentId: string, date?: string): ValuationPoint {
    const day = cleanDay(date);
    const points = getValuationPoints(instrumentId);
    const sameDay = points.find(point => point.date === day);
    if (sameDay) return sameDay;
    const latest = latestValuation(points, dayTime(day));
    if (!latest) throw new ValuationError('not_found');
    return recordValuation({ instrumentId, date: day, value: latest.value, currency: latest.currency, origin: 'confirmed' });
}

/** Moves the points of an asset merged into another one; the target keeps its own point on a shared day. */
export function moveValuations(fromInstrumentId: string, toInstrumentId: string): void {
    if (fromInstrumentId === toInstrumentId) return;
    ensureMigrated();
    const all = db.getValuationPoints();
    if (!all.some(point => point.instrumentId === fromInstrumentId)) return;
    const targetDays = new Set(all.filter(point => point.instrumentId === toInstrumentId).map(point => point.date));
    db.saveValuationPoints(all
        .filter(point => point.instrumentId !== fromInstrumentId || !targetDays.has(point.date))
        .map(point => (point.instrumentId === fromInstrumentId ? { ...point, instrumentId: toInstrumentId } : point)));
}

/**
 * A fixed unit value for the assets of a symbol (a euro fund is worth 1 per unit), recorded only when
 * their latest value differs. An asset not created yet is skipped: it gets the value at a later sync.
 */
export function ensureUnitValueBySymbol(symbol: string, value: number, currency?: string): void {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    for (const instrument of db.getInstruments()) {
        if (instrument.marketIdentifier.symbol.trim().toUpperCase() !== clean) continue;
        const latest = latestValuation(getValuationPoints(instrument.id));
        if (latest?.value === value) continue;
        try {
            recordValuation({ instrumentId: instrument.id, value, currency: currency ?? instrument.denominationCurrency });
        } catch {
            // An invalid currency from a provider leaves the asset without a value, as before
        }
    }
}

// ---------------------------------------------------------------------------
// Service (UI, AI tools)
// ---------------------------------------------------------------------------

export const valuationService = {
    list: async (instrumentId: string): Promise<ValuationPoint[]> => {
        await delay(50);
        return getValuationPoints(instrumentId);
    },
    record: async (input: ValuationInput): Promise<ValuationPoint> => {
        await delay(50);
        return recordValuation(input);
    },
    update: async (id: string, patch: ValuationPatch): Promise<ValuationPoint> => {
        await delay(50);
        return updateValuation(id, patch);
    },
    remove: async (id: string): Promise<ValuationPoint> => {
        await delay(50);
        return deleteValuation(id);
    },
    confirm: async (instrumentId: string, date?: string): Promise<ValuationPoint> => {
        await delay(50);
        return confirmValuation(instrumentId, date);
    },
};
