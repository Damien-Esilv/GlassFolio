/**
 * Rates checked on the user's own machine (Epic E59 — TGLA-393): at most once a week, the app asks OpenFisca France or
 * GOV.UK itself whether a value of the registry changed. No server of GlassFolio takes part, and nothing about the user
 * is sent. Without an answer, the rates known stay.
 *
 *   France          a new value applies by itself when it dates from the first day of a tax year not final yet and moves
 *                   little; otherwise the user is asked. An older value never replaces a newer one: OpenFisca can be
 *                   months behind the law.
 *   United Kingdom  GOV.UK writes prose: a figure that left its page is shown to the user, who reads the new one.
 *   By hand         any value, with the page it comes from. It wins until it is removed.
 */
import { delay, isRealUserVaultActive } from '../../db';
import { taxYearContaining, taxYearsUntil, taxYearWindow } from '../core/taxYear';
import { listRegistryTaxYears, pickBundled, resolveRegistryEntry } from './loadRegistry';
import { correctEntry, readRates, subscribeRates, writeRates, type RateChange, type RateValue } from './rateCorrections';
import { listParams, type RegistryCountry, type RegistryEntry, type RegistryParam } from './schema';
import { GOVUK_CONTENT_URL, missingFigures, trimGovukContent, UK_FIGURE_CHECKS, UK_PAGES } from './sources/govuk.mjs';
import { FR_PARAMETER_MAP, officialValue, OPENFISCA_PARAMETER_URL, sameValue, trimOpenFiscaParameter } from './sources/openfisca.mjs';

const DAY_MS = 86_400_000;
const CHECK_EVERY_MS = 7 * DAY_MS;
const RETRY_AFTER_MS = DAY_MS;
const TIMEOUT_MS = 20_000;
const REQUESTS_AT_ONCE = 6;
/** A value that moves by more than this is asked about, even when everything else says it is right */
const SURE_MOVE = 0.25;
/** Tax years of the registry still worth checking: the one running, the one being declared, the one before it */
const YEARS_CHECKED = 3;

export interface RateCheckResult {
    /** `recent`: checked less than a week ago; `off`: turned off, or no vault of the user's own */
    state: 'done' | 'recent' | 'off' | 'unreachable';
    applied: number;
    proposed: number;
    /** Sources that did not answer */
    failed: number;
}

export interface RateStatus {
    automatic: boolean;
    checkedAt?: string;
    /** Whether a source answered the last time */
    reachable: boolean;
    waiting: number;
}

export type RateResult = { success: true } | { success: false; error: 'invalid_value' | 'invalid_source' | 'unknown_rate' | 'value_needed' | 'not_found' };

const idOf = (origin: RateChange['origin'], jurisdiction: RegistryCountry, taxYear: string, path: string): string => `${origin}:${jurisdiction}:${taxYear}:${path}`;
const paramOf = (entry: RegistryEntry, path: string): RegistryParam | undefined => listParams(entry.params).find(found => found.path === path)?.param;
const nothing = (state: RateCheckResult['state']): RateCheckResult => ({ state, applied: 0, proposed: 0, failed: 0 });

/** Whether every number of a value stays close to what it replaces, row by row. */
function movesLittle(before: unknown, after: unknown): boolean {
    if (typeof before === 'number' && typeof after === 'number') return Math.abs(after - before) <= Math.abs(before) * SURE_MOVE;
    if (Array.isArray(before) && Array.isArray(after)) return before.length === after.length && before.every((row, index) => movesLittle(row, after[index]));
    if (before && after && typeof before === 'object') return Object.entries(before).every(([key, value]) => key === 'from' && typeof value === 'string' || movesLittle(value, (after as Record<string, unknown>)[key]));
    return before === after;
}

/** Reads each address once, a few at a time. What fails is left out. */
async function readAll<T>(ids: readonly string[], urlOf: (id: string) => string, trim: (raw: unknown) => T, fetcher: typeof fetch): Promise<Map<string, T>> {
    const answers = new Map<string, T>();
    const waiting = [...ids];
    const next = async (): Promise<void> => {
        for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
            try {
                const response = await fetcher(urlOf(id), { headers: { Accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT_MS) });
                if (response.ok) answers.set(id, trim(await response.json()));
            } catch {
                // Offline, slow or not an answer: this source counts as failed
            }
        }
    };
    await Promise.all(Array.from({ length: REQUESTS_AT_ONCE }, next));
    return answers;
}

interface Findings {
    /** What each source read says now */
    found: RateChange[];
    /** Ids the sources read answer for: a former finding among them that is not found again is over */
    covered: Set<string>;
    failed: number;
    answered: number;
}

async function checkFrance(now: Date, fetcher: typeof fetch): Promise<Findings> {
    const ids = [...new Set(FR_PARAMETER_MAP.map(({ id }) => id))];
    const parameters = await readAll(ids, id => `${OPENFISCA_PARAMETER_URL}${id}`, trimOpenFiscaParameter, fetcher);
    const known = listRegistryTaxYears('FR');
    const last = known[known.length - 1];
    const years = [...new Set([...known, ...taxYearsUntil('FR', last, now.toISOString().slice(0, 10))])].sort().slice(-YEARS_CHECKED);
    const manual = new Set(readRates().items.filter(({ origin }) => origin === 'manual').map(({ taxYear, path }) => `${taxYear}:${path}`));
    const found: RateChange[] = [];
    const covered = new Set<string>();
    for (const taxYear of years) {
        const bundled = pickBundled('FR', taxYear);
        const start = taxYearWindow('FR', taxYear)?.start;
        if (!bundled || !start) continue;
        const carried = bundled.taxYear !== taxYear;
        // A year not in the app starts from the last one as it now stands, corrections included
        const entry = (carried ? resolveRegistryEntry('FR', bundled.taxYear)?.entry : undefined) ?? bundled;
        for (const link of FR_PARAMETER_MAP) {
            const param = paramOf(entry, link.path);
            const parameter = parameters.get(link.id);
            if (!param || param.kind === 'ratio' || !parameter) continue;
            const id = idOf('official', 'FR', taxYear, link.path);
            covered.add(id);
            const official = officialValue(parameter, link, taxYear);
            if (!official || sameValue(official.value, param.value)) continue;
            const since = entry.sources.find(source => source.id === param.sourceId)?.effectiveFrom ?? start;
            const open = carried || entry.status === 'provisional';
            // Dated like the value of the app, or before: OpenFisca is late, or read the law otherwise
            if (carried ? official.from < start : open ? official.from < since : official.from <= since) continue;
            const change: RateChange = {
                id, jurisdiction: 'FR', taxYear, path: link.path, origin: 'official', state: 'proposed', value: official.value as RateValue, previous: param.value,
                sourceUrl: `${OPENFISCA_PARAMETER_URL}${link.id}`, effectiveFrom: official.from, recordedAt: now.toISOString(),
            };
            if (!correctEntry(entry, change)) continue;
            const sure = open && (official.from === start || link.read === 'schedule') && movesLittle(param.value, official.value) && !manual.has(`${taxYear}:${link.path}`);
            found.push(sure ? { ...change, state: 'applied' } : change);
        }
    }
    return { found, covered, failed: ids.length - parameters.size, answered: parameters.size };
}

async function checkUnitedKingdom(now: Date, fetcher: typeof fetch): Promise<Findings> {
    const pages = await readAll(UK_PAGES, slug => `${GOVUK_CONTENT_URL}${slug}`, trimGovukContent, fetcher);
    const taxYear = taxYearContaining('UK', now.toISOString().slice(0, 10));
    const entry = resolveRegistryEntry('UK', taxYear)?.entry;
    const missing = entry ? missingFigures(entry.params, pages) : [];
    const known = entry ? listParams(entry.params) : [];
    return {
        found: missing.map(({ path, page, updatedAt }) => ({
            id: idOf('official', 'UK', taxYear, path), jurisdiction: 'UK', taxYear, path, origin: 'official', state: 'proposed', previous: (known.find(param => param.path === path)?.param as { value: RateValue }).value,
            sourceUrl: `https://www.gov.uk/${page}`, ...(updatedAt ? { effectiveFrom: updatedAt } : {}), recordedAt: now.toISOString(),
        })),
        covered: new Set(pages.size === UK_PAGES.length ? known.map(({ path }) => idOf('official', 'UK', taxYear, path)) : missing.map(({ path }) => idOf('official', 'UK', taxYear, path))),
        failed: UK_PAGES.length - pages.size,
        answered: pages.size,
    };
}

/** The same finding as before: what the user decided about it stands. */
const isSame = (before: RateChange, now: RateChange): boolean =>
    now.value === undefined ? before.value === undefined && before.effectiveFrom === now.effectiveFrom : sameValue(before.value, now.value);

const FOLLOWED: Record<RegistryCountry, ReadonlySet<string>> = {
    FR: new Set(FR_PARAMETER_MAP.map(({ path }) => path)),
    UK: new Set(UK_FIGURE_CHECKS.map(({ path }) => path)),
};

const running = new Map<RegistryCountry, Promise<RateCheckResult>>();

async function runCheck(country: RegistryCountry, now: Date, fetcher: typeof fetch): Promise<RateCheckResult> {
    const { found, covered, failed, answered } = await (country === 'FR' ? checkFrance : checkUnitedKingdom)(now, fetcher);
    const { items, checks } = readRates();
    const attemptedAt = now.toISOString();
    if (answered === 0) {
        writeRates({ checks: { ...checks, [country]: { ...checks[country], attemptedAt, reachable: false } } });
        return { ...nothing('unreachable'), failed };
    }
    const before = new Map(items.map(item => [item.id, item]));
    const kept = found.map(change => {
        const known = before.get(change.id);
        return known && isSame(known, change) ? known : change;
    });
    writeRates({
        items: [...items.filter(({ id }) => !covered.has(id)), ...kept],
        checks: { ...checks, [country]: { checkedAt: attemptedAt, attemptedAt, reachable: true } },
    });
    const fresh = kept.filter(change => before.get(change.id) !== change);
    return { state: 'done', applied: fresh.filter(({ state }) => state === 'applied').length, proposed: fresh.filter(({ state }) => state === 'proposed').length, failed };
}

const isHttps = (url: string): boolean => {
    try {
        return new URL(url).protocol === 'https:';
    } catch {
        return false;
    }
};

export const taxRateService = {
    /**
     * Asks the official sources of a country. By itself, at most once a week (the next day when none answered) and only
     * in the user's own vault; `force` when they ask for it.
     */
    async check(country: RegistryCountry, { force = false, now = new Date(), fetcher = fetch }: { force?: boolean; now?: Date; fetcher?: typeof fetch } = {}): Promise<RateCheckResult> {
        const pending = running.get(country);
        if (pending) return pending;
        if (!force) {
            const { automatic, checks } = readRates();
            if (!automatic || !isRealUserVaultActive()) return nothing('off');
            const last = checks[country];
            if (last && now.getTime() - Date.parse(last.attemptedAt) < (last.reachable ? CHECK_EVERY_MS : RETRY_AFTER_MS)) return nothing('recent');
        }
        const check = runCheck(country, now, fetcher).finally(() => running.delete(country));
        running.set(country, check);
        return check;
    },

    /** What changed since this version of the app, by tax year (latest first): in force, waiting for the user, or refused. */
    changes(country: RegistryCountry): RateChange[] {
        return readRates().items.filter(({ jurisdiction }) => jurisdiction === country).sort((a, b) => b.taxYear.localeCompare(a.taxYear) || a.path.localeCompare(b.path));
    },

    status(country: RegistryCountry): RateStatus {
        const { automatic, checks } = readRates();
        const check = checks[country];
        return {
            automatic,
            ...(check?.checkedAt ? { checkedAt: check.checkedAt } : {}),
            reachable: check?.reachable ?? true,
            waiting: taxRateService.changes(country).filter(({ state }) => state === 'proposed').length,
        };
    },

    /** Paths of the values a source is asked about; the others change with the app, or by hand. */
    followed(country: RegistryCountry): ReadonlySet<string> {
        return FOLLOWED[country];
    },

    async setAutomatic(automatic: boolean): Promise<void> {
        await delay(50);
        writeRates({ automatic });
    },

    /** Uses a value found at an official source; what the user had written for it goes. */
    async accept(id: string): Promise<RateResult> {
        await delay(50);
        const { items } = readRates();
        const change = items.find(item => item.id === id);
        if (!change) return { success: false, error: 'not_found' };
        if (change.value === undefined) return { success: false, error: 'value_needed' };
        const manual = idOf('manual', change.jurisdiction, change.taxYear, change.path);
        writeRates({ items: items.filter(item => item.id !== manual).map(item => (item === change ? { ...item, state: 'applied' as const } : item)) });
        return { success: true };
    },

    /** Goes back to the value of the app: an official change is not asked again, a correction by hand is removed. */
    async dismiss(id: string): Promise<RateResult> {
        await delay(50);
        const { items } = readRates();
        const change = items.find(item => item.id === id);
        if (!change) return { success: false, error: 'not_found' };
        writeRates({ items: change.origin === 'manual' ? items.filter(item => item !== change) : items.map(item => (item === change ? { ...item, state: 'dismissed' as const } : item)) });
        return { success: true };
    },

    /** Corrects a value by hand, with the page it comes from. */
    async setRate({ jurisdiction, taxYear, path, value, sourceUrl }: { jurisdiction: RegistryCountry; taxYear: string; path: string; value: RateValue; sourceUrl: string }): Promise<RateResult> {
        await delay(50);
        const bundled = taxYearWindow(jurisdiction, taxYear) ? pickBundled(jurisdiction, taxYear) : undefined;
        const param = bundled && paramOf(bundled, path);
        if (!bundled || !param || param.kind === 'ratio') return { success: false, error: 'unknown_rate' };
        if (!isHttps(sourceUrl)) return { success: false, error: 'invalid_source' };
        const change: RateChange = {
            id: idOf('manual', jurisdiction, taxYear, path), jurisdiction, taxYear, path, origin: 'manual', state: 'applied', value, previous: param.value, sourceUrl, recordedAt: new Date().toISOString(),
        };
        if (!correctEntry(bundled, change)) return { success: false, error: 'invalid_value' };
        const replaced = new Set([change.id, idOf('official', jurisdiction, taxYear, path)]);
        writeRates({ items: [...readRates().items.filter(({ id }) => !replaced.has(id)), change] });
        return { success: true };
    },

    subscribe: subscribeRates,
};
