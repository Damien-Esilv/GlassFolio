/**
 * Five times more operations take about five times longer to read (TGLA-449). A step that compares each operation with
 * all the others would take up to twenty-five times longer: it shows here, before someone with ten years of operations
 * meets it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cashflowService } from '../../../src/services/cashflow/cashflowService';
import { db } from '../../../src/services/db';
import { loadDemoData } from '../../../src/services/demoData';
import { portfolioService } from '../../../src/services/portfolioService';
import { forgetDerived } from '../../../src/services/storage/derived';
import { taxReportService } from '../../../src/services/tax/taxReportService';
import type { FiscalProfile, UnifiedTransaction } from '../../../src/types';

const FEWER = 5_000;
const MORE = 25_000;
/** A step that reads each operation once takes five to six times longer; pairing the transfers by comparing them all took fifteen */
const LIMIT = 10;
/** The first try is slower, whatever the calculation; another program can slow more of them down, never all */
const TRIES = { least: 3, most: 10 };
const DAY = 86_400_000;

/** The storage of a browser, without its limit of 5 MB: online, a journal this long is in memory, decrypted. */
class Memory implements Storage {
    private readonly records = new Map<string, string>();
    get length(): number { return this.records.size; }
    key(index: number): string | null { return [...this.records.keys()][index] ?? null; }
    getItem(key: string): string | null { return this.records.get(key) ?? null; }
    setItem(key: string, value: string): void { this.records.set(key, value); }
    removeItem(key: string): void { this.records.delete(key); }
    clear(): void { this.records.clear(); }
}

/** Ten years made of the operations of the demo, five of a bank for one investment: most amounts differ, some come back. */
function tenYears(demo: readonly UnifiedTransaction[], count: number): UnifiedTransaction[] {
    const banks = new Set(db.getAccounts().filter(({ type }) => type === 'checking' || type === 'savings').map(({ id }) => id));
    const bank = demo.filter(({ accountId }) => banks.has(accountId));
    const invested = demo.filter(({ accountId }) => !banks.has(accountId));
    const last = Date.UTC(2026, 11, 31);
    return Array.from({ length: count }, (_, i): UnifiedTransaction => {
        const list = i % 6 === 0 ? invested : bank;
        const model = list[(i * 7) % list.length];
        const day = new Date(last - ((i * 7919) % 3650) * DAY).toISOString();
        const amount = list === bank && i % 7 !== 0 ? (Number(model.amountPrimary) * (0.3 + ((i * 31) % 1400) / 1000)).toFixed(2) : model.amountPrimary;
        return { ...model, id: `op-${i}`, rowHash: `hash-${i}`, transactionDate: day, amountPrimary: amount, rawLabel: `${model.rawLabel ?? model.label} ${i % 97}` };
    });
}

const ALONE = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } } } as FiscalProfile;

const browser = globalThis.localStorage;
const journals = new Map<number, Storage>();

/** What `work` gives where the operations of `memory` are stored; the browser's own storage is emptied between the tests. */
async function withStored<T>(memory: Storage, work: () => T | Promise<T>): Promise<T> {
    vi.stubGlobal('localStorage', memory);
    forgetDerived();
    try {
        return await work();
    } finally {
        vi.stubGlobal('localStorage', browser);
        forgetDerived();
    }
}

beforeAll(async () => {
    // No answer from the network, at once: only the calculations are timed
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await loadDemoData();
    const demo = db.getUnifiedTransactions();
    for (const count of [FEWER, MORE]) {
        const memory = new Memory();
        await withStored(memory, () => db.saveUnifiedTransactions(tenYears(demo, count)));
        journals.set(count, memory);
    }
});
afterAll(() => { vi.unstubAllGlobals(); });

/** Milliseconds that `read` takes with `count` operations, once they are decoded. */
const time = (count: number, read: () => Promise<unknown>): Promise<number> => withStored(journals.get(count)!, async () => {
    expect(db.getUnifiedTransactions()).toHaveLength(count);
    const start = performance.now();
    await read();
    return performance.now() - start;
});

describe('a journal of ten years', () => {
    it.each<[string, () => Promise<unknown>]>([
        ['the cash flow', () => cashflowService.getSummary({ preset: 'all' })],
        ['the positions', () => portfolioService.recalculatePositions()],
        ['the curve of the dashboard', () => portfolioService.getDashboardSummary('ALL')],
        ['the tax report', () => taxReportService.getTaxReport('2025', ALONE)],
    ])('%s takes no more than its share of time', async (_what, read) => {
        let fewer = Infinity;
        let more = Infinity;
        for (let tries = 0; tries < TRIES.least || (tries < TRIES.most && more / fewer >= LIMIT); tries++) {
            fewer = Math.min(fewer, await time(FEWER, read));
            more = Math.min(more, await time(MORE, read));
        }
        expect(more / fewer).toBeLessThan(LIMIT);
    }, 60_000);
});
