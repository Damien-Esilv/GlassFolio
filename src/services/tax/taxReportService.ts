/**
 * The year's tax report for the pages and the AI tools (Epic E55 — TGLA-361): the jurisdiction chosen in the profile
 * computes it from the journal, with exchange rates and crypto prices of each operation's day.
 *
 * A report is kept in memory with the records it comes from (TGLA-449): it goes when one of them changes, when the vault
 * is locked, and a few minutes later when a rate or a price was missing.
 */
import type { FiscalProfile } from '../../types/types.backend';
import { inTurn } from '../../utils/pageTurn';
import { db } from '../db';
import { derived } from '../storage/derived';
import { getJurisdiction, normalizeFiscalProfile, type JurisdictionId } from './jurisdictions';
import type { HouseholdSpec, TaxJurisdictionModule } from './jurisdictions/types';
import type { TaxYearWindow } from './core/taxYear';
import { coinSymbol, type CryptoPriceLookup } from './engine/cryptoRows';
import type { EarnedIncomeEntry } from './engine/earnedIncome';
import { addDays } from './engine/levers';
import { TAX_ENGINE_VERSION, type TaxReport } from './engine/report';
import { rowCurrency, taxInput, type EnrichedTransaction, type RateLookup, type TaxComputationInput, type TaxJournal } from './engine/transactions';
import { LATEST_CORRECTION_DAYS } from './engine/withholding';
import { loadCryptoPrices, readManualPrices, type CryptoPriceRequest } from './collect/historicalPrices';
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

/** How long a report is shown before what it lacks (a rate or a price: offline, source paused) is asked for again */
const INCOMPLETE_LIFETIME_MS = 5 * 60_000;

interface KeptReport {
    /** Shared by the pages that ask for it while it is worked out */
    report: Promise<TaxReport>;
    /** Set when a rate or a price was missing: its source may answer later */
    expiresAt?: number;
}

/** What the reports are worked out from, with those already worked out: all go when one of these records changes. */
const taxSources = derived(() => {
    // The prices typed by hand are read with the market's, when the rules ask for them
    readManualPrices();
    const journal: TaxJournal = { transactions: db.getUnifiedTransactions(), accounts: db.getAccounts(), institutes: db.getInstitutes(), instruments: db.getInstruments() };
    return { journal, reports: new Map<string, KeptReport>() };
});

/**
 * Last day whose operations count for a year: the tax withheld on an income can be corrected that long after it. What is
 * bought again after a British sale counts for 30 days.
 */
const lastDayFor = (year: TaxYearWindow): string => addDays(year.end, LATEST_CORRECTION_DAYS);

/** Currencies of the operations up to `lastDay` that are not the tax currency. */
function foreignCurrencies({ transactions, accounts, instruments }: TaxJournal, lastDay: string, target: string): string[] {
    const accountById = new Map(accounts.map(account => [account.id, account]));
    const instrumentById = new Map(instruments.map(instrument => [instrument.id, instrument]));
    const codes = new Set<string>();
    for (const { transactionDate, originalCurrency, accountId, instrumentId } of transactions) {
        if (transactionDate.slice(0, 10) > lastDay) continue;
        codes.add(rowCurrency({ originalCurrency, account: accountById.get(accountId), instrument: instrumentById.get(instrumentId) }));
    }
    codes.delete(target);
    return [...codes];
}

/** The journal in the tax currency. `complete`: every rate that counts was the official one of its day. */
async function convertedJournal(journal: TaxJournal, currency: string, lastDay: string): Promise<{ input: TaxComputationInput; complete: boolean }> {
    const rates = await loadTaxRates(currency, foreignCurrencies(journal, lastDay, currency));
    let complete = true;
    const lookup: RateLookup = (code, day) => {
        if (day > lastDay) return undefined;
        const found = rates.lookup(code, day);
        if (!found || found.estimated || found.standIn) complete = false;
        return found;
    };
    const convert = (): TaxComputationInput => {
        complete = true;
        return taxInput(journal, currency, lookup);
    };
    let input = await inTurn(convert);
    while (await rates.fetchMissing()) input = await inTurn(convert);
    rates.keep();
    return { input, complete };
}

/** CoinGecko id of each coin of the journal, by the symbol the calculation asks for it. */
function coinIds(rows: readonly EnrichedTransaction[]): Map<string, string> {
    const ids = new Map<string, string>();
    for (const tx of rows) {
        const id = tx.instrument?.type === 'crypto' ? tx.instrument.marketIdentifier.coingeckoId : undefined;
        if (id) ids.set(coinSymbol(tx), id);
    }
    return ids;
}

/**
 * Runs the rules with the market prices they ask for. They say themselves which ones they need, and a price can call for
 * another (what a deposit cost decides what left with a transfer): they run again until they ask for nothing new, which
 * happens in two or three rounds, since a price is never asked for twice.
 */
async function computeWithPrices(compute: (priceAt: CryptoPriceLookup) => TaxReport, ids: ReadonlyMap<string, string>, currency: string): Promise<{ report: TaxReport; complete: boolean }> {
    const known = new Map<string, number | undefined>();
    for (;;) {
        const asked = new Map<string, CryptoPriceRequest>();
        const report = await inTurn(() => compute((symbol, day) => {
            const key = `${symbol}|${day}`;
            const coingeckoId = ids.get(symbol);
            if (!known.has(key)) asked.set(key, { symbol, day, ...(coingeckoId ? { coingeckoId } : {}) });
            return known.get(key);
        }));
        if (asked.size === 0) return { report, complete: [...known.values()].every(price => price !== undefined) };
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
        const module = getJurisdiction(resolved.jurisdiction) as TaxJurisdictionModule;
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
        const { journal, reports } = taxSources();
        const key = JSON.stringify([resolved.jurisdiction, resolved.subdivisionId, yearProfile, members, taxYear, TAX_ENGINE_VERSION, earnedIncome, businessProfit, birthDates, main, period, supposed ? supposed.map(({ id, value }) => [id, value]) : ratesPrint()]);
        const kept = reports.get(key);
        if (kept && Date.now() < (kept.expiresAt ?? Infinity)) return kept.report;

        const options = { taxYear, profile: yearProfile, subdivisionId: resolved.subdivisionId, earnedIncome, birthDates, ...(businessProfit !== undefined ? { businessProfit } : {}), ...(main ? { main } : {}), ...(period ? { period } : {}) };
        const work = async (): Promise<TaxReport> => {
            const { input, complete } = await convertedJournal(members ? allocateToReturn(journal, members) : journal, module.currency, lastDayFor(window));
            const priced = await computeWithPrices(
                cryptoPriceAt => supposing(supposed ?? appliedChanges(), () => module.compute({ ...input, cryptoPriceAt }, options)),
                coinIds(input.rows),
                module.currency,
            );
            if (!complete || !priced.complete) entry.expiresAt = Date.now() + INCOMPLETE_LIFETIME_MS;
            return priced.report;
        };
        const entry: KeptReport = { report: work() };
        reports.set(key, entry);
        // Nothing is kept of a failure: the next page asks again
        entry.report.catch(() => reports.delete(key));
        return entry.report;
    },
};
