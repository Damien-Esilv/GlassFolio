/**
 * Money received once (Epic E59 — TGLA-390), kept encrypted in `glassfolio_windfalls`: gifts, estates, winnings, sales
 * and loans, each with what the user's country makes of it, and the large transfers whose origin the app asks about.
 */
import { cashflowService } from '../../cashflow/cashflowService';
import { delay } from '../../db';
import { dayTime, localDay } from '../../portfolio/valuationHistory';
import { SELF_ID, type ReturnPeriod } from '../household/household';
import { householdService } from '../household/householdService';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import { yearStore } from '../yearStore';
import { isOnReturn, unusualInflows, WINDFALL_KINDS, type Inflow, type ReceivedWindfall, type Windfall, type WindfallKind, type WindfallView } from './windfall';

export const WINDFALLS_STORAGE_KEY = 'glassfolio_windfalls';

export type WindfallInput = Omit<Windfall, 'id' | 'kind' | 'taxYear' | 'updatedAt'> & { id?: string; kind: WindfallKind };
export type WindfallError = 'invalid_kind' | 'invalid_date' | 'invalid_amount' | 'missing_tie';
export type WindfallResult = { success: true; windfall: ReceivedWindfall } | { success: false; error: WindfallError };

const MAX_NAME = 80;
const KINDS: ReadonlySet<string> = new Set([...WINDFALL_KINDS, 'ignored']);
const store = yearStore<Windfall>(WINDFALLS_STORAGE_KEY, item => KINDS.has(item.kind) && typeof item.amount === 'number' && typeof item.date === 'string');
const round2 = (value: number): number => Math.round(value * 100) / 100;
const isReceived = (item: Windfall): item is ReceivedWindfall => item.kind !== 'ignored';
const receivedIn = (jurisdiction: JurisdictionId): ReceivedWindfall[] =>
    store.read().filter(isReceived).filter(item => item.jurisdiction === jurisdiction).sort((a, b) => a.date.localeCompare(b.date));

export const windfallService = {
    /** Money received in a year by the members of a return (everyone when absent), oldest first, with what to do. */
    ofYear(jurisdiction: JurisdictionId, taxYear: string, members: readonly string[] | null = null, period?: ReturnPeriod): WindfallView[] {
        const { windfalls } = getJurisdiction(jurisdiction);
        const all = receivedIn(jurisdiction);
        const birthDates = householdService.birthDates(jurisdiction, taxYear);
        return all
            .filter(windfall => windfall.taxYear === taxYear && isOnReturn(windfall, members, period))
            .map(windfall => ({ windfall, advice: windfalls.advise(windfall, all.filter(({ id }) => id !== windfall.id), birthDates) }));
    },

    async list(jurisdiction: JurisdictionId, taxYear: string): Promise<WindfallView[]> {
        await delay(100);
        return windfallService.ofYear(jurisdiction, taxYear);
    },

    /** Everything recorded, whatever the year, oldest first. */
    received: receivedIn,

    find(jurisdiction: JurisdictionId, id: string): ReceivedWindfall | undefined {
        return receivedIn(jurisdiction).find(item => item.id === id);
    },

    /** What was received before the year: gifts of one person add up over many years. */
    earlier(jurisdiction: JurisdictionId, taxYear: string): ReceivedWindfall[] {
        const start = getJurisdiction(jurisdiction).taxYear.window(taxYear)?.start ?? '';
        return receivedIn(jurisdiction).filter(({ date }) => date < start);
    },

    /** Adds one, or changes it. Its date sets the year; answers its country does not ask for are left out. */
    async save(input: WindfallInput): Promise<WindfallResult> {
        await delay(120);
        const module = getJurisdiction(input.jurisdiction);
        if (!module.windfalls.kinds.includes(input.kind)) return { success: false, error: 'invalid_kind' };
        if (Number.isNaN(dayTime(input.date)) || input.date > localDay()) return { success: false, error: 'invalid_date' };
        if (!Number.isFinite(input.amount) || input.amount <= 0) return { success: false, error: 'invalid_amount' };
        const taxYear = module.taxYear.containing(input.date);
        const from = input.from?.trim().slice(0, MAX_NAME);
        const facts = { ...input, from: from || undefined, amount: round2(input.amount), taxYear };
        const asked = module.windfalls.questions(facts);
        if (asked.includes('tie') && !input.tie) return { success: false, error: 'missing_tie' };
        const answers = Object.fromEntries(asked.map(name => [name, facts[name]] as const).filter(([, value]) => value !== undefined && value !== false && value !== ''));
        const windfall: ReceivedWindfall = {
            id: input.id ?? crypto.randomUUID(),
            jurisdiction: input.jurisdiction,
            taxYear,
            kind: input.kind,
            date: input.date,
            amount: facts.amount,
            ...(input.memberId && input.memberId !== SELF_ID ? { memberId: input.memberId } : {}),
            ...answers,
            ...(input.operationId ? { operationId: input.operationId } : {}),
            updatedAt: new Date().toISOString(),
        };
        store.put(windfall);
        return { success: true, windfall };
    },

    async remove(id: string): Promise<boolean> {
        await delay(80);
        return store.remove(id);
    },

    /** Large, unusual transfers of the year nothing explains yet. The app asks; it never decides. */
    async unexplained(jurisdiction: JurisdictionId, taxYear: string): Promise<Inflow[]> {
        const module = getJurisdiction(jurisdiction);
        const window = module.taxYear.window(taxYear);
        if (!window) return [];
        const end = new Date(`${window.end}T00:00:00Z`);
        end.setUTCDate(end.getUTCDate() + 1);
        const operations = await cashflowService.listOperations({ start: window.start, end: end.toISOString().slice(0, 10), direction: 'in', currency: module.currency });
        const known = new Set(store.read().flatMap(({ operationId }) => (operationId ? [operationId] : [])));
        return unusualInflows(
            operations
                .filter(({ excluded, categoryKind, amount }) => !excluded && categoryKind === 'income' && amount > 0)
                .map(({ id, date, amount, label, merchantKey, categoryId }) => ({ id, date: date.slice(0, 10), amount, label, merchantKey, categoryId })),
            known,
        );
    },

    /** The transfer is nothing to declare: it is not asked about again. */
    async ignore(jurisdiction: JurisdictionId, { id, date, amount }: Pick<Inflow, 'id' | 'date' | 'amount'>): Promise<void> {
        await delay(50);
        store.put({ id: `ignored:${id}`, jurisdiction, taxYear: getJurisdiction(jurisdiction).taxYear.containing(date), kind: 'ignored', date, amount, operationId: id, updatedAt: new Date().toISOString() });
    },
};
