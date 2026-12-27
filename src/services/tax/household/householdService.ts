/**
 * The user's household (Epic E58 — TGLA-378), kept encrypted in `glassfolio_household`: the people once, their
 * situation year by year. A year with no entry takes the last one before it, without what belongs to a single year
 * (a marriage, a support payment), and says which year it comes from.
 */
import { appStorage } from '../../storage/appStorage';
import { delay, isRealUserVaultActive } from '../../db';
import { buildDemoHousehold } from '../../mockData.household';
import { localDay } from '../../portfolio/valuationHistory';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import {
    CHILD_PARENTS,
    consistentYear,
    DEPENDANT_CARES,
    HOUSEHOLD_RELATIONS,
    HOUSEHOLD_STATUSES,
    isPartnerId,
    jointIdOf,
    jointPartnerOf,
    PARTNER_ID,
    RESIDENCE_STATUSES,
    RETURN_CLAIMS,
    SCHOOLING_LEVELS,
    SELF_ID,
    type HouseholdMember,
    type HouseholdYear,
    type HouseholdYearView,
} from './household';

export const HOUSEHOLD_STORAGE_KEY = 'glassfolio_household';

const MAX_NAME_LENGTH = 60;
const MAX_MEMBERS = 20;

export type HouseholdError = 'invalid_year' | 'invalid_member' | 'invalid_date' | 'invalid_amount' | 'invalid_status' | 'invalid_plan';
export type HouseholdResult = { success: true } | { success: false; error: HouseholdError };

export interface HouseholdInput {
    members: HouseholdMember[];
    year: HouseholdYear;
}

/** Someone an account can belong to; the page words the user, and a joint account (named after who shares it once there were several partners). */
export interface AccountHolder {
    id: string;
    name: string;
}

interface Store {
    version: 1;
    members: HouseholdMember[];
    years: Record<string, HouseholdYear>;
}

const emptyStore = (): Store => ({ version: 1, members: [], years: {} });

function read(): Store {
    const raw = appStorage.getItem(HOUSEHOLD_STORAGE_KEY);
    // The demo has a sample household until something is saved; a real vault starts empty
    if (!raw) return isRealUserVaultActive() ? emptyStore() : { version: 1, ...buildDemoHousehold() };
    try {
        const parsed = JSON.parse(raw) as Partial<Store>;
        const members = Array.isArray(parsed.members) ? parsed.members.filter(member => Boolean(member) && typeof member.id === 'string' && HOUSEHOLD_RELATIONS.includes(member.relation)) : [];
        const years = Object.fromEntries(Object.entries(parsed.years ?? {}).filter(([, year]) => Boolean(year) && HOUSEHOLD_STATUSES.includes(year.status) && Array.isArray(year.dependants)));
        return { version: 1, members, years };
    } catch {
        return emptyStore();
    }
}

const yearKey = (jurisdiction: JurisdictionId, taxYear: string): string => `${jurisdiction}:${taxYear}`;

/** A real day of the calendar, today at the latest. */
function isPastDay(value: string): boolean {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
    return parsed !== null && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value) && value <= localDay();
}

const isAmount = (value: number | undefined): boolean => value === undefined || (Number.isFinite(value) && value >= 0);

function validate(jurisdiction: JurisdictionId, taxYear: string, input: HouseholdInput): HouseholdError | null {
    const { taxYear: { window: windowOf }, household: spec } = getJurisdiction(jurisdiction);
    const window = windowOf(taxYear);
    if (!window) return 'invalid_year';
    const { members, year } = input;
    if (!HOUSEHOLD_STATUSES.includes(year.status) || (year.filing !== 'own' && year.filing !== 'attached')) return 'invalid_status';
    const ids = new Set(members.map(member => member.id));
    const reserved = members.some(member => member.id === SELF_ID || jointPartnerOf(member.id) !== null || isPartnerId(member.id) !== (member.relation === 'partner'));
    if (members.length > MAX_MEMBERS || ids.size !== members.length || reserved || members.some(member => !HOUSEHOLD_RELATIONS.includes(member.relation))) return 'invalid_member';
    if (year.partnerId !== undefined && !(isPartnerId(year.partnerId) && ids.has(year.partnerId))) return 'invalid_member';
    const seen = new Set<string>();
    for (const dependant of year.dependants) {
        if (!ids.has(dependant.memberId) || isPartnerId(dependant.memberId) || seen.has(dependant.memberId) || !DEPENDANT_CARES.includes(dependant.care)) return 'invalid_member';
        if (dependant.schooling !== undefined && !SCHOOLING_LEVELS.includes(dependant.schooling)) return 'invalid_member';
        if (dependant.childOf !== undefined && !CHILD_PARENTS.includes(dependant.childOf)) return 'invalid_member';
        if (dependant.claimedBy !== undefined && !RETURN_CLAIMS.includes(dependant.claimedBy)) return 'invalid_member';
        if (!isAmount(dependant.supportPaid) || !isAmount(dependant.familySize)) return 'invalid_amount';
        seen.add(dependant.memberId);
    }
    const births = [year.birthDate, ...members.map(member => member.birthDate)];
    if (births.some(day => day !== undefined && !isPastDay(day))) return 'invalid_date';
    const events = [year.unionDate, year.separationDate, year.deathDate];
    if (events.some(day => day !== undefined && (!isPastDay(day) || day < window.start || day > window.end))) return 'invalid_date';
    const { studentLoan, residence } = year;
    if (studentLoan?.plan !== undefined && !spec.loanPlans?.(taxYear).includes(studentLoan.plan)) return 'invalid_plan';
    if (residence?.status !== undefined && !RESIDENCE_STATUSES.includes(residence.status)) return 'invalid_status';
    if (residence?.status === 'arrived' || residence?.status === 'left') {
        if (!residence.date || !isPastDay(residence.date) || residence.date < window.start || residence.date > window.end) return 'invalid_date';
    }
    if (year.parents && !(isAmount(year.parents.taxableIncome) && Number.isFinite(year.parents.shares) && year.parents.shares >= 1)) return 'invalid_amount';
    return null;
}

/** What is still true the next year. */
function carriedOver(year: HouseholdYear): HouseholdYear {
    const { unionDate: _unionDate, separateReturns: _separateReturns, separationDate: _separationDate, deathDate: _deathDate, parents: _parents, residence, ...kept } = year;
    // Someone who lives abroad still does; an arrival or a departure is the event of one year
    const { date: _date, status, ...lasting } = residence ?? {};
    return consistentYear({ ...kept, residence: { ...lasting, ...(status === 'abroad' ? { status } : {}) }, dependants: year.dependants.map(({ supportPaid: _supportPaid, ...dependant }) => dependant) });
}

export const householdService = {
    /** Everyone entered besides the user. Without artificial latency: the tax computation reads it synchronously. */
    members(): HouseholdMember[] {
        return read().members;
    },

    /** The situation of a tax year, or the latest one before it; null when nothing was entered. */
    yearOf(jurisdiction: JurisdictionId, taxYear: string): HouseholdYearView | null {
        const { years } = read();
        const own = years[yearKey(jurisdiction, taxYear)];
        if (own) return own;
        const previous = Object.keys(years)
            .filter(key => key.startsWith(`${jurisdiction}:`))
            .map(key => key.slice(jurisdiction.length + 1))
            .filter(year => year < taxYear)
            .sort()
            .pop();
        return previous ? { ...carriedOver(years[yearKey(jurisdiction, previous)]), carriedFrom: previous } : null;
    },

    /** Birth dates known in a tax year, by person: a student's exemption depends on it. */
    birthDates(jurisdiction: JurisdictionId, taxYear: string): Record<string, string> {
        const own = householdService.yearOf(jurisdiction, taxYear)?.birthDate;
        return Object.fromEntries([...(own ? [[SELF_ID, own]] : []), ...read().members.flatMap(member => (member.birthDate ? [[member.id, member.birthDate]] : []))]);
    },

    async get(jurisdiction: JurisdictionId, taxYear: string): Promise<{ members: HouseholdMember[]; year: HouseholdYearView | null }> {
        await delay(50);
        return { members: householdService.members(), year: householdService.yearOf(jurisdiction, taxYear) };
    },

    /** Saves the people and the situation of one year. */
    async save(jurisdiction: JurisdictionId, taxYear: string, input: HouseholdInput): Promise<HouseholdResult> {
        await delay(100);
        const error = validate(jurisdiction, taxYear, input);
        if (error) return { success: false, error };
        const store = read();
        const { carriedFrom: _carriedFrom, ...entered } = input.year as HouseholdYearView;
        const year = consistentYear(entered);
        const members = input.members.map(member => ({ ...member, name: member.name.trim().slice(0, MAX_NAME_LENGTH) }));
        const known = new Set(members.map(member => member.id));
        // Someone removed leaves every year they were in
        const years = Object.fromEntries(Object.entries(store.years).map(([key, { partnerId, ...value }]) => [key, {
            ...value, ...(partnerId && known.has(partnerId) ? { partnerId } : {}), dependants: value.dependants.filter(dependant => known.has(dependant.memberId)),
        }]));
        const next: Store = { version: 1, members, years: { ...years, [yearKey(jurisdiction, taxYear)]: year } };
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify(next));
        return { success: true };
    },

    /** Who an account can belong to; empty while the user is alone, so nothing is asked of them. */
    holders(): AccountHolder[] {
        const { members } = read();
        if (members.length === 0) return [];
        const partners = members.filter(({ id }) => isPartnerId(id));
        return [
            { id: SELF_ID, name: '' },
            ...members.map(({ id, name }) => ({ id, name })),
            ...partners.map(({ id, name }) => ({ id: jointIdOf(id), name: partners.length > 1 ? name : '' })),
        ];
    },

    newMemberId: (): string => `member-${crypto.randomUUID().slice(0, 8)}`,

    newPartnerId: (): string => `${PARTNER_ID}-${crypto.randomUUID().slice(0, 8)}`,
};
