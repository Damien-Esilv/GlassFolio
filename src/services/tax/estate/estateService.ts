/**
 * Estates (Epic E60 — TGLA-432), kept encrypted in `glassfolio_estate`: the household's own, which follows its accounts,
 * its loans and its tax return, and those of relatives, typed by hand. What a relative owns is only here: it is never
 * part of the user's wealth.
 */
import { accountLabel } from '../../../utils/accountLabel';
import { currencyService } from '../../currencyService';
import { db, delay } from '../../db';
import { liabilityService } from '../../liabilities/liabilityService';
import { demoData } from '../../demoData';
import { accountHoldings, moneyPaidIn } from '../../portfolio/accountHoldings';
import { localDay } from '../../portfolio/valuationHistory';
import { portfolioService } from '../../portfolioService';
import { householdService } from '../household/householdService';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import { windfallService } from '../windfall/windfallService';
import { recordStore } from '../yearStore';
import type { EstateFile, EstateGift, EstateSide } from './estate';
import { applyChanges, changesOf, consistentEstate, type EstateChanges } from './estateChanges';
import { knownEstate, type HouseholdFacts } from './estatePrefill';
import { checkEstate, type EstateError } from './estateSchema';
import { emptyEstate, newLineId, relativeFile, type RelativeTie } from './relatives';

export const ESTATE_STORAGE_KEY = 'glassfolio_estate';
/** The user's own file, and their partner's */
export const HOUSEHOLD_CASE = 'household';
/** One of the people the files are about, in the address of the page: `?who=` */
export const whoOf = (id: string, side: EstateSide): string => `${id}:${side}`;
export function whoIn(address: string | null): { id: string; side: EstateSide } {
    const [, id, side] = /^(.+):(main|partner)$/.exec(address ?? '') ?? [];
    return id ? { id, side: side as EstateSide } : { id: HOUSEHOLD_CASE, side: 'main' };
}

export interface EstateRecord {
    id: string;
    jurisdiction: JurisdictionId;
    /** The user, among the people of a relative's file */
    self?: string;
    changes: EstateChanges;
    updatedAt: string;
}

export interface EstateCase {
    id: string;
    file: EstateFile;
    /** What the app knows by itself; nothing for a relative */
    known: EstateFile;
    self?: string;
}

/** The country, and the part of it the user lives in */
export interface EstatePlace {
    jurisdiction: JurisdictionId;
    subdivisionId?: string | null;
}

/** The day a file is about: today, unless the user gave another one. */
export const estateDay = ({ day }: Pick<EstateFile, 'day'>): string => day ?? localDay();
/** The day given is over: nothing can be done differently any more. */
export const hasHappened = ({ day }: Pick<EstateFile, 'day'>): boolean => day !== undefined && day < localDay();

/** Someone whose file is opened by hand */
export interface Relative {
    name: string;
    tie: RelativeTie;
    birthDate?: string;
}

export type EstateResult = { success: true; saved: EstateCase } | { success: false; error: EstateError; at?: string };

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value);
const store = recordStore<EstateRecord>(ESTATE_STORAGE_KEY, ({ changes }) => isObject(changes) && isObject(changes.facts) && isObject(changes.lines) && isObject(changes.added), () => demoData()?.buildDemoEstates());
/** One household, but a file for each country: they do not ask the same things */
const householdId = (jurisdiction: JurisdictionId): string => `${HOUSEHOLD_CASE}:${jurisdiction}`;
const recordId = (id: string, jurisdiction: JurisdictionId): string => (id === HOUSEHOLD_CASE ? householdId(jurisdiction) : id);
const regionOf = ({ jurisdiction, subdivisionId }: EstatePlace): string | undefined => (getJurisdiction(jurisdiction).subdivision?.kind === 'region' ? subdivisionId ?? undefined : undefined);

type Held = Pick<HouseholdFacts, 'holdings' | 'loans' | 'payments'>;

/** What the household owns and owes today, in the country's currency. */
async function heldIn(jurisdiction: JurisdictionId): Promise<Held> {
    const module = getJurisdiction(jurisdiction);
    const [positions, loans] = await Promise.all([portfolioService.getPositions(), liabilityService.list()]);
    const institutes = new Map(db.getInstitutes().map(institute => [institute.id, institute]));
    const accounts = new Map(db.getAccounts().map(account => [account.id, { ...account, label: accountLabel(account, institutes) }]));
    const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
    const transactions = db.getUnifiedTransactions();
    const payments = moneyPaidIn(transactions);
    const currencyOf = (code: string | undefined): string => (code || module.currency).trim().toUpperCase();
    const rates = await currencyService.getExchangeRates([...positions.map(({ currency }) => currencyOf(currency)), ...payments.map(({ currency }) => currency), ...loans.map(({ liability }) => currencyOf(liability.currency))], module.currency);
    const converted = (amount: number, currency: string | undefined): number => amount * (rates[currencyOf(currency)] ?? 1);
    return {
        holdings: accountHoldings(positions, transactions).map(({ position, accountId, share }) => {
            const instrument = position.instrumentId ? instruments.get(position.instrumentId) : undefined;
            return {
                id: instrument?.id ?? position.id, name: position.instrument || position.symbol, details: instrument?.details, account: accounts.get(accountId),
                value: converted((Number(position.marketValue) || 0) * share, position.currency), gain: converted((Number(position.unrealizedPL) || 0) * share, position.currency),
            };
        }),
        loans: loans.map(({ liability, remainingShare }) => ({ id: liability.id, label: liability.name, amount: converted(remainingShare, liability.currency), instrumentId: liability.linkedInstrumentId })),
        payments: payments.map(({ accountId, day, amount, currency }) => ({ accountId, day, amount: converted(amount, currency) })),
    };
}

/** What the app knows of the household today. */
function householdEstate(place: EstatePlace, held: Held): EstateFile {
    const { jurisdiction } = place;
    const { estate, taxYear } = getJurisdiction(jurisdiction);
    const day = localDay();
    return knownEstate(estate, { jurisdiction, region: regionOf(place), day, members: householdService.members(), year: householdService.yearOf(jurisdiction, taxYear.containing(day)), ...held });
}

/** A file with what the user said of it; null when what is saved makes no sense. */
function opened(known: EstateFile, record: EstateRecord | undefined): EstateFile | null {
    if (!record) return known;
    const module = getJurisdiction(known.jurisdiction);
    try {
        const checked = checkEstate(module, applyChanges(known, record.changes));
        return checked.success ? consistentEstate(checked.file, module.estate) : null;
    } catch {
        return null;
    }
}

const recordOf = (id: string, jurisdiction: JurisdictionId): EstateRecord | undefined => store.read().find(record => record.id === recordId(id, jurisdiction) && record.jurisdiction === jurisdiction);

/** Gifts the user received from a relative and recorded: they count when that relative dies. */
const giftsFrom = (jurisdiction: JurisdictionId, name: string, tie: RelativeTie, personId: string): EstateGift[] =>
    windfallService.received(jurisdiction)
        .filter(windfall => (windfall.kind === 'cash_gift' || windfall.kind === 'goods_gift') && !windfall.memberId && !windfall.occasion && windfall.tie === tie && windfall.from?.toLowerCase() === name.toLowerCase())
        .map(({ date, amount }) => ({ id: newLineId(), personId, date, amount }));

/** The household's file, then those of relatives. */
function casesOf(place: EstatePlace, held: Held): EstateCase[] {
    const { jurisdiction } = place;
    const known = householdEstate(place, held);
    const relatives = store.read().filter(record => record.jurisdiction === jurisdiction && record.id !== householdId(jurisdiction));
    return [
        { id: HOUSEHOLD_CASE, file: opened(known, recordOf(HOUSEHOLD_CASE, jurisdiction)) ?? known, known },
        ...relatives.flatMap(record => {
            const empty = emptyEstate(jurisdiction);
            const file = opened(empty, record);
            return file?.main.name ? [{ id: record.id, file, known: empty, ...(record.self ? { self: record.self } : {}) }] : [];
        }).sort((a, b) => (a.file.main.name ?? '').localeCompare(b.file.main.name ?? '')),
    ];
}

export const estateService = {
    /** Every file, as it is today. */
    async list(place: EstatePlace): Promise<EstateCase[]> {
        return casesOf(place, await heldIn(place.jurisdiction));
    },

    /** The same files without looking into the household's accounts: enough for who is in them, and what was given. */
    outline: (place: EstatePlace): EstateCase[] => casesOf(place, { holdings: [], loans: [], payments: [] }),

    /** Checks a file, then keeps what differs from what the app knows by itself. */
    async save({ id, file, known, self }: EstateCase): Promise<EstateResult> {
        await delay(80);
        const { jurisdiction } = file;
        const module = getJurisdiction(jurisdiction);
        const checked = checkEstate(module, file);
        if (!checked.success) return checked;
        const kept = consistentEstate(checked.file, module.estate);
        if (id !== HOUSEHOLD_CASE && !kept.main.name) return { success: false, error: 'missing_name' };
        const changes = changesOf(known, kept);
        // What was said of an account the app cannot show today is not forgotten
        const lines = { ...recordOf(id, jurisdiction)?.changes.lines };
        for (const { id: line } of [known.people, known.assets, known.debts, known.contracts, known.gifts].flat()) delete lines[line];
        store.put({ id: recordId(id, jurisdiction), jurisdiction, ...(self ? { self } : {}), changes: { ...changes, lines: { ...lines, ...changes.lines } }, updatedAt: new Date().toISOString() });
        return { success: true, saved: { id, file: kept, known, ...(self ? { self } : {}) } };
    },

    /** A file about a relative, with the user in their place in the family: nothing is kept until it is saved. */
    draft(place: EstatePlace, { name, tie, birthDate }: Relative): EstateCase {
        const { jurisdiction } = place;
        const me = householdService.yearOf(jurisdiction, getJurisdiction(jurisdiction).taxYear.containing(localDay()));
        const { file, self } = relativeFile({ jurisdiction, region: regionOf(place), name: name.trim(), tie, me: { birthDate: me?.birthDate }, ...(birthDate ? { birthDate } : {}) });
        return { id: crypto.randomUUID(), file: { ...file, gifts: giftsFrom(jurisdiction, name.trim(), tie, self) }, known: emptyEstate(jurisdiction), self };
    },

    add: (place: EstatePlace, relative: Relative): Promise<EstateResult> => estateService.save(estateService.draft(place, relative)),

    /** Deletes a relative's file; for the household, goes back to what the app knows by itself. */
    async remove(id: string, jurisdiction: JurisdictionId): Promise<boolean> {
        await delay(80);
        return store.remove(recordId(id, jurisdiction));
    },
};
