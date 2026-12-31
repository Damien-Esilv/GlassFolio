/**
 * Earned income by tax year (Epic E55 — TGLA-374): one line per employer, benefit or pension, read from a payslip on
 * the device, entered by hand, or estimated from the cash flow. Kept encrypted in `glassfolio_earned_income`; only
 * the figures, the period and the file name are stored, never the document.
 *
 * Several employers, a two-month contract or a bonus one year and not the next are each a line of the year they were
 * paid in: the tax is annual, the lines add up. A year without any line is unknown, never zero.
 */
import { appStorage } from '../../storage/appStorage';
import { delay, isRealUserVaultActive } from '../../db';
import { demoData } from '../../demoData';
import { cashflowService } from '../../cashflow/cashflowService';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import { daysOf, SELF_ID, type ReturnPeriod } from '../household/household';
import {
    EARNED_INCOME_KINDS,
    EARNED_INCOME_SOURCES,
    lineInPeriod,
    summarizeEarnedIncome,
    UNKNOWN_EARNED_INCOME,
    type EarnedIncomeEntry,
    type EarnedIncomeKind,
    type EarnedIncomeNature,
    type EarnedIncomeSource,
    type EarnedIncomeYear,
} from '../engine/earnedIncome';

export const EARNED_INCOME_STORAGE_KEY = 'glassfolio_earned_income';

const MAX_LABEL_LENGTH = 80;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface EarnedIncomeLine {
    id: string;
    jurisdiction: JurisdictionId;
    taxYear: string;
    kind: EarnedIncomeKind;
    /** A student job, an apprenticeship, support received… (E58); ordinary when absent */
    nature?: EarnedIncomeNature;
    /** Employer, pension fund, benefit… (empty: the figure carried over from the former single field) */
    label: string;
    /** France: net taxable (net imposable); United Kingdom: gross pay. In the jurisdiction's currency. */
    amount: number;
    source: EarnedIncomeSource;
    /** Income tax withheld at source on it (prélèvement à la source, PAYE) */
    taxWithheld?: number;
    /** Pay period, YYYY-MM-DD, when known */
    periodStart?: string;
    periodEnd?: string;
    /** Name of the file the figures were read from; the file itself is never kept */
    fileName?: string;
    /** Household member it belongs to (E58); the user when absent */
    memberId?: string;
    createdAt: string;
    updatedAt: string;
}

export type EarnedIncomeInput = Pick<EarnedIncomeLine, 'jurisdiction' | 'taxYear' | 'kind' | 'label' | 'amount' | 'source'>
    & Partial<Pick<EarnedIncomeLine, 'nature' | 'taxWithheld' | 'periodStart' | 'periodEnd' | 'fileName' | 'memberId'>>;

export type EarnedIncomeError = 'invalid_year' | 'invalid_amount' | 'invalid_kind' | 'invalid_source' | 'invalid_period' | 'not_found';

export type EarnedIncomeResult<T> = { success: true; value: T } | { success: false; error: EarnedIncomeError };

/** One payer seen in the cash flow of the year: the salary category, money in, not excluded. */
export interface CashflowIncomeEstimate {
    label: string;
    amount: number;
    operations: number;
}

/** What adding a year up reads of a line */
type SummedLine = EarnedIncomeEntry & Pick<EarnedIncomeLine, 'periodStart' | 'periodEnd'>;

interface Store {
    version: 1;
    lines: EarnedIncomeLine[];
    /** Actual professional costs claimed instead of the flat deduction (France), by `jurisdiction:taxYear`, then `:memberId` for anyone but the user */
    actualExpenses: Record<string, number>;
    /** The former single figure of the fiscal profile has been carried over */
    legacyMigrated: boolean;
}

const emptyStore = (): Store => ({ version: 1, lines: [], actualExpenses: {}, legacyMigrated: false });

function read(): Store {
    const raw = appStorage.getItem(EARNED_INCOME_STORAGE_KEY);
    // The demo shows sample lines until something is saved; a real vault starts empty
    const demoLines = raw || isRealUserVaultActive() ? undefined : demoData()?.buildDemoEarnedIncome();
    if (!raw) return demoLines ? { ...emptyStore(), lines: demoLines, legacyMigrated: true } : emptyStore();
    try {
        const parsed = JSON.parse(raw) as Partial<Store>;
        return {
            version: 1,
            lines: Array.isArray(parsed.lines) ? parsed.lines.filter(isLine) : [],
            actualExpenses: parsed.actualExpenses && typeof parsed.actualExpenses === 'object' ? parsed.actualExpenses : {},
            legacyMigrated: parsed.legacyMigrated === true,
        };
    } catch {
        return emptyStore();
    }
}

function write(store: Store): void {
    appStorage.setItem(EARNED_INCOME_STORAGE_KEY, JSON.stringify(store));
}

function isLine(value: unknown): value is EarnedIncomeLine {
    const line = value as EarnedIncomeLine;
    return Boolean(line) && typeof line.id === 'string' && (line.jurisdiction === 'FR' || line.jurisdiction === 'UK')
        && typeof line.taxYear === 'string' && (EARNED_INCOME_KINDS as readonly string[]).includes(line.kind)
        && (EARNED_INCOME_SOURCES as readonly string[]).includes(line.source) && Number.isFinite(line.amount);
}

const yearKey = (jurisdiction: JurisdictionId, taxYear: string): string => `${jurisdiction}:${taxYear}`;
const costsKey = (jurisdiction: JurisdictionId, taxYear: string, memberId: string = SELF_ID): string => `${yearKey(jurisdiction, taxYear)}${memberId === SELF_ID ? '' : `:${memberId}`}`;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Employer names compared without case, accents or punctuation: "ACME S.A.S." and "Acme SAS" are one payer. */
const payerKey = (label: string): string => label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const newId = (): string => `earned-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;

/** A tax year the jurisdiction can compute: one of the registry's, up to the one in course. */
function isSupportedYear(jurisdiction: JurisdictionId, taxYear: string): boolean {
    return getJurisdiction(jurisdiction).taxYear.supported(new Date().toISOString()).includes(taxYear);
}

/** Checks and cleans an entry; the tax year must be one the jurisdiction computes. */
function validate(input: EarnedIncomeInput): EarnedIncomeResult<EarnedIncomeInput> {
    if (!isSupportedYear(input.jurisdiction, input.taxYear)) return { success: false, error: 'invalid_year' };
    if (!(EARNED_INCOME_KINDS as readonly string[]).includes(input.kind)) return { success: false, error: 'invalid_kind' };
    if (!(EARNED_INCOME_SOURCES as readonly string[]).includes(input.source)) return { success: false, error: 'invalid_source' };
    if (input.nature !== undefined && !(getJurisdiction(input.jurisdiction).earnedIncome.natures[input.kind] ?? []).includes(input.nature)) return { success: false, error: 'invalid_kind' };
    if (!Number.isFinite(input.amount) || input.amount < 0) return { success: false, error: 'invalid_amount' };
    if (input.taxWithheld !== undefined && (!Number.isFinite(input.taxWithheld) || input.taxWithheld < 0)) return { success: false, error: 'invalid_amount' };
    for (const day of [input.periodStart, input.periodEnd]) {
        if (day !== undefined && !ISO_DAY.test(day)) return { success: false, error: 'invalid_period' };
    }
    if (input.periodStart && input.periodEnd && input.periodStart > input.periodEnd) return { success: false, error: 'invalid_period' };
    return {
        success: true,
        value: {
            ...input,
            label: input.label.trim().slice(0, MAX_LABEL_LENGTH),
            amount: round2(input.amount),
            ...(input.taxWithheld !== undefined ? { taxWithheld: round2(input.taxWithheld) } : {}),
            ...(input.fileName ? { fileName: input.fileName.slice(0, 200) } : {}),
        },
    };
}

export const earnedIncomeService = {
    /** Lines of one tax year, largest first. */
    async list(jurisdiction: JurisdictionId, taxYear: string): Promise<EarnedIncomeLine[]> {
        await delay(50);
        return earnedIncomeService.linesOf(jurisdiction, taxYear);
    },

    /** Lines of one tax year, without the artificial latency (the tax computation reads them synchronously). */
    linesOf(jurisdiction: JurisdictionId, taxYear: string): EarnedIncomeLine[] {
        return read().lines
            .filter(line => line.jurisdiction === jurisdiction && line.taxYear === taxYear)
            .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
    },

    /** Tax years that have at least one line, newest first. */
    yearsWithLines(jurisdiction: JurisdictionId): string[] {
        return [...new Set(read().lines.filter(line => line.jurisdiction === jurisdiction).map(line => line.taxYear))].sort().reverse();
    },

    /**
     * What the tax computation receives for the year: unknown when there is no line. `members`, `period`: those of one
     * return. `supposed`: income counted as if it were saved (TGLA-400).
     */
    yearSummary(jurisdiction: JurisdictionId, taxYear: string, members?: readonly string[] | null, period?: ReturnPeriod, supposed: readonly EarnedIncomeEntry[] = []): EarnedIncomeYear {
        const store = read();
        const saved = store.lines.filter(line => line.jurisdiction === jurisdiction && line.taxYear === taxYear);
        const lines: SummedLine[] = [...saved, ...supposed].filter(line => !members || members.includes(line.memberId ?? SELF_ID));
        if (lines.length === 0) return UNKNOWN_EARNED_INCOME;
        const costs = Object.fromEntries([...new Set(lines.map(line => line.memberId ?? SELF_ID))]
            .map(memberId => [memberId, store.actualExpenses[costsKey(jurisdiction, taxYear, memberId)] ?? 0]));
        const year = getJurisdiction(jurisdiction).taxYear.window(taxYear);
        if (!period || !year) return summarizeEarnedIncome(lines, costs);
        const inside = lines.flatMap(line => lineInPeriod(line, period, year) ?? []);
        const part = daysOf(period) / daysOf(year);
        const partCosts = Object.fromEntries(Object.entries(costs).map(([memberId, amount]) => [memberId, period.whole.includes(memberId) ? amount : round2(amount * part)]));
        return { ...summarizeEarnedIncome(inside.map(({ line }) => line), partCosts), known: true, ...(inside.some(({ prorated }) => prorated) ? { prorated: true } : {}) };
    },

    actualExpenses(jurisdiction: JurisdictionId, taxYear: string, memberId?: string): number | undefined {
        return read().actualExpenses[costsKey(jurisdiction, taxYear, memberId)];
    },

    async addLine(input: EarnedIncomeInput): Promise<EarnedIncomeResult<EarnedIncomeLine>> {
        await delay(80);
        const checked = validate(input);
        if (!checked.success) return checked;
        const now = new Date().toISOString();
        const line: EarnedIncomeLine = { ...checked.value, id: newId(), createdAt: now, updatedAt: now };
        const store = read();
        write({ ...store, lines: [...store.lines, line] });
        return { success: true, value: line };
    },

    async updateLine(id: string, patch: Partial<Omit<EarnedIncomeInput, 'jurisdiction'>>): Promise<EarnedIncomeResult<EarnedIncomeLine>> {
        await delay(80);
        const store = read();
        const current = store.lines.find(line => line.id === id);
        if (!current) return { success: false, error: 'not_found' };
        const checked = validate({ ...current, ...patch });
        if (!checked.success) return checked;
        const updated: EarnedIncomeLine = { ...current, ...checked.value, updatedAt: new Date().toISOString() };
        write({ ...store, lines: store.lines.map(line => (line.id === id ? updated : line)) });
        return { success: true, value: updated };
    },

    async removeLine(id: string): Promise<EarnedIncomeResult<null>> {
        await delay(50);
        const store = read();
        if (!store.lines.some(line => line.id === id)) return { success: false, error: 'not_found' };
        write({ ...store, lines: store.lines.filter(line => line.id !== id) });
        return { success: true, value: null };
    },

    /** Replaces every line of a year at once (the AI tool, an import of several payslips). */
    async replaceYear(jurisdiction: JurisdictionId, taxYear: string, inputs: ReadonlyArray<Omit<EarnedIncomeInput, 'jurisdiction' | 'taxYear'>>): Promise<EarnedIncomeResult<EarnedIncomeLine[]>> {
        await delay(80);
        const now = new Date().toISOString();
        const lines: EarnedIncomeLine[] = [];
        for (const input of inputs) {
            const checked = validate({ ...input, jurisdiction, taxYear });
            if (!checked.success) return checked;
            lines.push({ ...checked.value, id: newId(), createdAt: now, updatedAt: now });
        }
        const store = read();
        write({ ...store, lines: [...store.lines.filter(line => !(line.jurisdiction === jurisdiction && line.taxYear === taxYear)), ...lines] });
        return { success: true, value: lines };
    },

    /**
     * Saves the figures read on a payslip and confirmed by the user. A year-to-date total (the December payslip, the
     * last of a contract, a P60) replaces every payslip line of the same payer for that year; a month alone is added
     * to the others.
     */
    async savePayslip(input: Omit<EarnedIncomeInput, 'source'>, cumulative: boolean): Promise<EarnedIncomeResult<EarnedIncomeLine>> {
        await delay(80);
        const checked = validate({ ...input, source: 'payslip' });
        if (!checked.success) return checked;
        const now = new Date().toISOString();
        const line: EarnedIncomeLine = { ...checked.value, id: newId(), createdAt: now, updatedAt: now };
        const store = read();
        const replaced = (other: EarnedIncomeLine): boolean => cumulative && other.source === 'payslip' && other.jurisdiction === line.jurisdiction
            && other.taxYear === line.taxYear && other.kind === line.kind && (other.memberId ?? SELF_ID) === (line.memberId ?? SELF_ID) && payerKey(other.label) === payerKey(line.label);
        write({ ...store, lines: [...store.lines.filter(other => !replaced(other)), line] });
        return { success: true, value: line };
    },

    /** Lines a cumulative payslip of this payer would replace in the year: the page says so before saving. */
    payslipLinesReplaced(jurisdiction: JurisdictionId, taxYear: string, kind: EarnedIncomeKind, label: string): EarnedIncomeLine[] {
        const key = payerKey(label);
        if (!key) return [];
        return earnedIncomeService.linesOf(jurisdiction, taxYear).filter(line => line.source === 'payslip' && line.kind === kind && payerKey(line.label) === key);
    },

    /** Uses the cash flow's estimate for the year: the former estimate is replaced, payslips and entries are kept. */
    async useCashflowEstimate(jurisdiction: JurisdictionId, taxYear: string, estimates: readonly CashflowIncomeEstimate[]): Promise<EarnedIncomeResult<EarnedIncomeLine[]>> {
        await delay(80);
        const now = new Date().toISOString();
        const lines: EarnedIncomeLine[] = [];
        for (const estimate of estimates) {
            const checked = validate({ jurisdiction, taxYear, kind: 'salary', label: estimate.label, amount: estimate.amount, source: 'cashflow' });
            if (!checked.success) return checked;
            lines.push({ ...checked.value, id: newId(), createdAt: now, updatedAt: now });
        }
        const store = read();
        const stale = (line: EarnedIncomeLine): boolean => line.jurisdiction === jurisdiction && line.taxYear === taxYear && line.source === 'cashflow';
        write({ ...store, lines: [...store.lines.filter(line => !stale(line)), ...lines] });
        return { success: true, value: lines };
    },

    /** Actual professional costs for the year (France), or null to go back to the flat deduction. */
    async setActualExpenses(jurisdiction: JurisdictionId, taxYear: string, amount: number | null, memberId?: string): Promise<EarnedIncomeResult<null>> {
        await delay(50);
        if (!isSupportedYear(jurisdiction, taxYear)) return { success: false, error: 'invalid_year' };
        if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return { success: false, error: 'invalid_amount' };
        const store = read();
        const actualExpenses = { ...store.actualExpenses };
        const key = costsKey(jurisdiction, taxYear, memberId);
        if (amount === null || amount === 0) delete actualExpenses[key];
        else actualExpenses[key] = round2(amount);
        write({ ...store, actualExpenses });
        return { success: true, value: null };
    },

    /**
     * Salaries received in the year according to the cash flow, by payer. It is net pay, not the taxable figure the
     * return asks for: the page and the report call it an estimate.
     */
    async estimateFromCashflow(jurisdiction: JurisdictionId, taxYear: string): Promise<CashflowIncomeEstimate[]> {
        const module = getJurisdiction(jurisdiction);
        const window = module.taxYear.window(taxYear);
        if (!window) return [];
        const end = new Date(`${window.end}T00:00:00Z`);
        end.setUTCDate(end.getUTCDate() + 1);
        const operations = await cashflowService.listOperations({
            start: window.start,
            end: end.toISOString().slice(0, 10),
            categoryId: 'salary',
            direction: 'in',
            currency: module.currency,
        });
        const byPayer = new Map<string, CashflowIncomeEstimate>();
        for (const operation of operations) {
            if (operation.excluded || operation.amount <= 0) continue;
            const key = operation.merchantKey || operation.label;
            const current = byPayer.get(key) ?? { label: operation.label, amount: 0, operations: 0 };
            current.amount = round2(current.amount + operation.amount);
            current.operations += 1;
            byPayer.set(key, current);
        }
        return [...byPayer.values()].sort((a, b) => b.amount - a.amount);
    },

    /**
     * Carries the former single "other taxable income" of the fiscal profile over, once, as a manual line of the tax
     * year in course, so nothing entered before is lost.
     */
    migrateLegacy(jurisdiction: JurisdictionId, taxYear: string, amount: number | undefined): void {
        const store = read();
        if (store.legacyMigrated) return;
        const lines = [...store.lines];
        if (typeof amount === 'number' && amount > 0 && !lines.some(line => line.jurisdiction === jurisdiction)
            && isSupportedYear(jurisdiction, taxYear)) {
            const now = new Date().toISOString();
            lines.push({ id: newId(), jurisdiction, taxYear, kind: 'other', label: '', amount: round2(amount), source: 'manual', createdAt: now, updatedAt: now });
        }
        write({ ...store, lines, legacyMigrated: true });
    },
};
