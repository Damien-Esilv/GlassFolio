/**
 * The year's tax report for the pages and the AI tools (Epic E55 — TGLA-361): the jurisdiction chosen in the profile
 * computes it from the journal, with exchange rates and crypto prices of each operation's day.
 *
 * The result is kept in memory for the same data, profile and year; any edit to the data (db data version), a locked
 * vault or a new registry revision computes it again.
 */
import type { FiscalProfile, Instrument, UnifiedTransaction, Account } from '../../types/types.backend';
import { db, delay } from '../db';
import { vaultService } from '../security/vaultService';
import { getJurisdiction, normalizeFiscalProfile, type JurisdictionId } from './jurisdictions';
import type { HouseholdSpec } from './jurisdictions/types';
import { coinSymbol, type CryptoPriceLookup } from './engine/cryptoRows';
import type { EarnedIncomeEntry, EarnedIncomeYear } from './engine/earnedIncome';
import { TAX_ENGINE_VERSION, type TaxReport } from './engine/report';
import type { TaxComputationInput } from './engine/transactions';
import { loadCryptoPrices, setManualPrices, type CryptoPriceRequest, type ManualPrice } from './collect/historicalPrices';
import { loadTaxRates } from './collect/historicalRates';
import { allocateToReturn, daysOf, type HouseholdYear, type ReturnPeriod } from './household/household';
import { householdService } from './household/householdService';
import { earnedIncomeService } from './income/earnedIncomeService';
import { businessYearService } from './business/businessYearService';
import { recordsFor } from './yearAmounts';
import { appliedChanges, ratesPrint, supposing, type RateChange } from './registry/rateCorrections';

/** One return of a year, when its household files several (TGLA-388). */
export interface ReturnScope {
    /** The person of its first column */
    main?: string;
    /** Who it covers; null while the household is unknown */
    members: readonly string[] | null;
    /** The household as that return states it */
    household: HouseholdYear | null;
    period?: ReturnPeriod;
    /** Rates to compute it with instead of the ones in force: what a change does (TGLA-393) */
    rates?: readonly RateChange[];
    /** Income added to the saved one: a partner who is only supposed (TGLA-400) */
    income?: readonly EarnedIncomeEntry[];
}

export class TaxProfileMissingError extends Error {
    constructor() {
        super('No tax jurisdiction chosen');
        this.name = 'TaxProfileMissingError';
    }
}

interface CachedReport {
    report: TaxReport;
    dataVersion: number;
    /** Set when prices are missing: a source may answer later */
    expiresAt?: number;
}

/** How long a report lacking market prices (offline, source paused) is shown before its prices are asked for again */
const INCOMPLETE_LIFETIME_MS = 5 * 60_000;

const cache = new Map<string, CachedReport>();
const inFlight = new Map<string, Promise<TaxReport>>();

vaultService.subscribeStatus(status => {
    if (status === 'locked') {
        cache.clear();
        inFlight.clear();
    }
});

/** Currencies of the rows up to the end of the year that are not the tax currency. */
function foreignCurrencies(transactions: readonly UnifiedTransaction[], accounts: readonly Account[], instruments: readonly Instrument[], end: string, target: string): string[] {
    const accountById = new Map(accounts.map(account => [account.id, account]));
    const instrumentById = new Map(instruments.map(instrument => [instrument.id, instrument]));
    const codes = new Set<string>();
    for (const tx of transactions) {
        if (tx.transactionDate.slice(0, 10) > end) continue;
        const currency = (tx.originalCurrency || accountById.get(tx.accountId)?.defaultCurrency
            || (tx.instrumentId ? instrumentById.get(tx.instrumentId)?.denominationCurrency : undefined) || 'EUR').toUpperCase();
        if (currency !== target) codes.add(currency);
    }
    return [...codes];
}

/** CoinGecko id of each coin of the journal, by the symbol the calculation asks for it. */
function coinIds(transactions: readonly UnifiedTransaction[], instruments: readonly Instrument[]): Map<string, string> {
    const byInstrument = new Map(instruments.filter(instrument => instrument.type === 'crypto').map(instrument => [instrument.id, instrument]));
    const ids = new Map<string, string>();
    for (const tx of transactions) {
        const instrument = tx.instrumentId ? byInstrument.get(tx.instrumentId) : undefined;
        if (instrument?.marketIdentifier.coingeckoId) ids.set(coinSymbol({ ...tx, instrument }), instrument.marketIdentifier.coingeckoId);
    }
    return ids;
}

/**
 * Runs a calculation with the market prices it asks for. It says itself which ones it needs, and a price can call for
 * another (what a deposit cost decides what left with a transfer): it runs again until it asks for nothing new, which
 * happens in two or three rounds, since a price is never asked for twice.
 */
async function computeWithPrices<T>(compute: (priceAt: CryptoPriceLookup) => T, ids: ReadonlyMap<string, string>, currency: string): Promise<{ result: T; complete: boolean }> {
    const known = new Map<string, number | undefined>();
    for (;;) {
        const asked = new Map<string, CryptoPriceRequest>();
        const result = compute((symbol, day) => {
            const key = `${symbol}|${day}`;
            const coingeckoId = ids.get(symbol);
            if (!known.has(key)) asked.set(key, { symbol, day, ...(coingeckoId ? { coingeckoId } : {}) });
            return known.get(key);
        });
        if (asked.size === 0) return { result, complete: [...known.values()].every(price => price !== undefined) };
        const prices = await loadCryptoPrices([...asked.values()], currency);
        for (const [key, { symbol, day }] of asked) known.set(key, prices.priceAt(symbol, day));
    }
}

export const taxReportService = {
    /** The jurisdiction and its profile, from the user's stored fiscal profile. */
    resolveProfile(profile: FiscalProfile | undefined): { jurisdiction: JurisdictionId; subdivisionId: string | null; profile: object } | null {
        const normalized = normalizeFiscalProfile(profile);
        if (!normalized.jurisdiction) return null;
        return {
            jurisdiction: normalized.jurisdiction,
            subdivisionId: normalized.subdivisionId,
            profile: normalized.byJurisdiction[normalized.jurisdiction],
        };
    },

    /**
     * The profile a tax year is computed with: the household of that year replaces what was typed by hand (shares,
     * family status). Null when no country is chosen.
     */
    profileOf(profile: FiscalProfile | undefined, taxYear: string, scope?: ReturnScope): object | null {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) return null;
        const year = scope ? scope.household : householdService.yearOf(resolved.jurisdiction, taxYear);
        if (!year) return resolved.profile;
        const { applyTo } = getJurisdiction(resolved.jurisdiction).household as HouseholdSpec<object>;
        return applyTo(resolved.profile, householdService.members(), year, taxYear);
    },

    /** Who the user's return of a year covers; null while its household is unknown: every account then counts. */
    returnMembers(jurisdiction: JurisdictionId, taxYear: string): string[] | null {
        const year = householdService.yearOf(jurisdiction, taxYear);
        return year ? getJurisdiction(jurisdiction).household.returnMembers(year) : null;
    },

    /** Tax year containing today in the profile's jurisdiction (the one being declared is the year before it). */
    defaultTaxYear(profile: FiscalProfile | undefined, todayIso: string = new Date().toISOString()): string | null {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) return null;
        const module = getJurisdiction(resolved.jurisdiction);
        const years = module.taxYear.supported(todayIso.slice(0, 10));
        const current = module.taxYear.containing(todayIso.slice(0, 10));
        // The year to declare: the last complete one
        const complete = years.filter(year => year < current);
        return complete[complete.length - 1] ?? years[years.length - 1] ?? null;
    },

    supportedTaxYears(profile: FiscalProfile | undefined, todayIso: string = new Date().toISOString()): string[] {
        const resolved = taxReportService.resolveProfile(profile);
        return resolved ? getJurisdiction(resolved.jurisdiction).taxYear.supported(todayIso.slice(0, 10)) : [];
    },

    /** The report of a tax year, computed by the profile's jurisdiction. `scope`: one of its returns instead of the household as a whole. */
    async getTaxReport(taxYear: string, profile: FiscalProfile | undefined, scope?: ReturnScope): Promise<TaxReport> {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) throw new TaxProfileMissingError();
        const module = getJurisdiction(resolved.jurisdiction);
        const window = module.taxYear.window(taxYear);
        if (!window) throw new Error(`Unknown tax year ${taxYear}`);
        // The former single income figure of the profile becomes a line of the year in course, once (TGLA-374)
        const legacyIncome = (resolved.profile as { otherTaxableIncome?: number }).otherTaxableIncome;
        earnedIncomeService.migrateLegacy(resolved.jurisdiction, module.taxYear.containing(new Date().toISOString()), legacyIncome);
        const yearProfile = taxReportService.profileOf(profile, taxYear, scope) ?? resolved.profile;
        const members = scope ? scope.members : taxReportService.returnMembers(resolved.jurisdiction, taxYear);
        const { main, period, rates: supposed, income } = scope ?? {};
        const earnedIncome = earnedIncomeService.yearSummary(resolved.jurisdiction, taxYear, members, period, income);
        const birthDates = householdService.birthDates(resolved.jurisdiction, taxYear);
        const businesses = recordsFor(businessYearService.ofYear(resolved.jurisdiction, taxYear), members, period ? daysOf(period) / daysOf(window) : 1);
        const businessProfit = businesses.length > 0 ? module.business.profit(businesses, taxYear) : undefined;
        const dataVersion = db.getDataVersion();
        const key = JSON.stringify([resolved.jurisdiction, resolved.subdivisionId, yearProfile, members, taxYear, TAX_ENGINE_VERSION, earnedIncome, businessProfit, birthDates, main, period, supposed ? supposed.map(({ id, value }) => [id, value]) : ratesPrint()]);
        const cached = cache.get(key);
        if (cached && cached.dataVersion === dataVersion && Date.now() < (cached.expiresAt ?? Infinity)) return cached.report;
        const flightKey = `${key}:${dataVersion}`;
        const pending = inFlight.get(flightKey);
        if (pending) return pending;

        const promise = (async () => {
            try {
                await delay(300);
                const journal = { transactions: db.getUnifiedTransactions(), accounts: db.getAccounts() };
                const { transactions, accounts } = members ? allocateToReturn(journal, members) : journal;
                const institutes = db.getInstitutes();
                const instruments = db.getInstruments();
                const currency = module.currency;
                const rates = await loadTaxRates(currency, foreignCurrencies(transactions, accounts, instruments, window.end, currency));
                const compute = module.compute as (input: TaxComputationInput, options: { taxYear: string; profile: object; subdivisionId?: string | null; earnedIncome: EarnedIncomeYear; businessProfit?: number; birthDates: Record<string, string>; main?: string; period?: ReturnPeriod }) => TaxReport;
                const run = (): Promise<{ result: TaxReport; complete: boolean }> => computeWithPrices(
                    cryptoPriceAt => supposing(supposed ?? appliedChanges(), () => compute(
                        { transactions, accounts, institutes, instruments, rateLookup: rates.lookup, cryptoPriceAt },
                        { taxYear, profile: yearProfile, subdivisionId: resolved.subdivisionId, earnedIncome, birthDates, ...(businessProfit !== undefined ? { businessProfit } : {}), ...(main ? { main } : {}), ...(period ? { period } : {}) },
                    )),
                    coinIds(transactions, instruments),
                    currency,
                );
                let computed = await run();
                while (await rates.fetchMissing()) computed = await run();
                const { result: report, complete } = computed;
                rates.keep();
                cache.set(key, { report, dataVersion, ...(complete ? {} : { expiresAt: Date.now() + INCOMPLETE_LIFETIME_MS }) });
                return report;
            } finally {
                inFlight.delete(flightKey);
            }
        })();
        inFlight.set(flightKey, promise);
        return promise;
    },

    /** Prices typed by hand for assets no source quotes on a disposal day (TGLA-358); the reports are then computed again. */
    setManualPrices(entries: readonly ManualPrice[]): void {
        setManualPrices(entries);
        taxReportService.clearCache();
    },

    clearCache(): void {
        cache.clear();
        inFlight.clear();
    },
};
