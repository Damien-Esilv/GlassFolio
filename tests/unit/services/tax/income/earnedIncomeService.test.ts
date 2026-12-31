/**
 * Earned income by tax year (TGLA-374): lines kept encrypted, a year without lines is unknown, the former single
 * figure is carried over once, and the cash flow gives an estimate by payer.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const operations = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../../../src/services/cashflow/cashflowService', () => ({ cashflowService: { listOperations: operations.list } }));

import { earnedIncomeService, EARNED_INCOME_STORAGE_KEY } from '../../../../../src/services/tax/income/earnedIncomeService';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { loadDemoData } from '../../../../../src/services/demoData';

const salary = { jurisdiction: 'FR' as const, taxYear: '2025', kind: 'salary' as const, label: 'ACME', amount: 30000, source: 'manual' as const };

describe('earnedIncomeService', () => {
    beforeAll(loadDemoData);

    beforeEach(() => {
        // A saved, empty store: without anything saved the demo's sample lines are shown
        appStorage.setItem(EARNED_INCOME_STORAGE_KEY, JSON.stringify({ version: 1, lines: [], actualExpenses: {}, legacyMigrated: false }));
        operations.list.mockReset();
    });

    it("shows the demo lines until something is saved: payslips and the partner's salary for past years, an estimate for the year in course", () => {
        appStorage.removeItem(EARNED_INCOME_STORAGE_KEY);
        const year = new Date().getUTCFullYear();
        expect(earnedIncomeService.linesOf('FR', String(year - 1)).map(line => line.source)).toEqual(['payslip', 'manual', 'payslip']);
        expect(earnedIncomeService.yearSummary('FR', String(year)).estimated).toBe(true);
        // The former single figure of the demo profile is not added on top
        earnedIncomeService.migrateLegacy('FR', String(year), 68000);
        expect(earnedIncomeService.linesOf('FR', String(year))).toHaveLength(1);
    });

    it('lets a year-to-date payslip replace the same payer\'s payslips of the year, and adds a month alone', async () => {
        const base = { jurisdiction: 'FR' as const, taxYear: '2025', kind: 'salary' as const, label: 'ACME SAS' };
        await earnedIncomeService.savePayslip({ ...base, amount: 2400, periodStart: '2025-01-01', periodEnd: '2025-01-31' }, false);
        await earnedIncomeService.savePayslip({ ...base, amount: 2400, periodStart: '2025-02-01', periodEnd: '2025-02-28' }, false);
        await earnedIncomeService.addLine({ ...base, amount: 1000, source: 'manual' });
        expect(earnedIncomeService.payslipLinesReplaced('FR', '2025', 'salary', 'Acme S.A.S.')).toHaveLength(2);
        await earnedIncomeService.savePayslip({ ...base, label: 'Acme S.A.S.', amount: 28800, taxWithheld: 2160, periodStart: '2025-01-01', periodEnd: '2025-12-31' }, true);
        const lines = earnedIncomeService.linesOf('FR', '2025');
        // The two months are replaced by the yearly total; the hand-entered line stays
        expect(lines.map(line => [line.source, line.amount])).toEqual([['payslip', 28800], ['manual', 1000]]);
    });

    it('replaces only the former cash flow estimate when a new one is used', async () => {
        await earnedIncomeService.addLine({ ...salary, source: 'cashflow', amount: 20000 });
        await earnedIncomeService.addLine({ ...salary, label: 'Pension', kind: 'pension', amount: 3000 });
        await earnedIncomeService.useCashflowEstimate('FR', '2025', [{ label: 'ACME', amount: 31000, operations: 12 }]);
        expect(earnedIncomeService.linesOf('FR', '2025').map(line => [line.source, line.amount])).toEqual([['cashflow', 31000], ['manual', 3000]]);
    });

    it('keeps one line per payer and sums the year by kind', async () => {
        await earnedIncomeService.addLine(salary);
        await earnedIncomeService.addLine({ ...salary, label: 'Bonus job', amount: 4500.555, source: 'payslip', taxWithheld: 300, fileName: 'bulletin.pdf' });
        await earnedIncomeService.addLine({ ...salary, kind: 'pension', label: 'Caisse', amount: 2000 });
        const summary = earnedIncomeService.yearSummary('FR', '2025');
        expect(summary).toMatchObject({ byKind: { salary: 34500.56, unemployment: 0, pension: 2000, other: 0 }, taxWithheld: 300, estimated: false, known: true });
        expect((await earnedIncomeService.list('FR', '2025')).map(line => line.label)).toEqual(['ACME', 'Bonus job', 'Caisse']);
        // Nothing of another year or country leaks in
        expect(earnedIncomeService.yearSummary('FR', '2024').known).toBe(false);
        expect(earnedIncomeService.yearSummary('UK', '2025-26').known).toBe(false);
    });

    it('refuses an amount below zero, an unknown year and a period that ends before it starts', async () => {
        expect(await earnedIncomeService.addLine({ ...salary, amount: -1 })).toEqual({ success: false, error: 'invalid_amount' });
        expect(await earnedIncomeService.addLine({ ...salary, taxYear: '1999' })).toEqual({ success: false, error: 'invalid_year' });
        expect(await earnedIncomeService.addLine({ ...salary, periodStart: '2025-12-31', periodEnd: '2025-01-01' })).toEqual({ success: false, error: 'invalid_period' });
        expect(earnedIncomeService.yearSummary('FR', '2025').known).toBe(false);
    });

    it('marks the year estimated when a line comes from the cash flow, and keeps actual costs apart', async () => {
        await earnedIncomeService.addLine({ ...salary, source: 'cashflow' });
        await earnedIncomeService.setActualExpenses('FR', '2025', 4200);
        expect(earnedIncomeService.yearSummary('FR', '2025')).toMatchObject({ estimated: true, actualExpenses: 4200 });
        await earnedIncomeService.setActualExpenses('FR', '2025', null);
        expect(earnedIncomeService.yearSummary('FR', '2025').actualExpenses).toBeUndefined();
    });

    it('updates, removes and replaces lines', async () => {
        const added = await earnedIncomeService.addLine(salary);
        if (!added.success) throw new Error('not added');
        expect((await earnedIncomeService.updateLine(added.value.id, { amount: 31000 })).success).toBe(true);
        expect(earnedIncomeService.yearSummary('FR', '2025').byKind.salary).toBe(31000);
        await earnedIncomeService.replaceYear('FR', '2025', [{ kind: 'unemployment', label: 'France Travail', amount: 6000, source: 'manual' }]);
        expect(earnedIncomeService.yearSummary('FR', '2025').byKind).toEqual({ salary: 0, unemployment: 6000, pension: 0, other: 0 });
        const [line] = earnedIncomeService.linesOf('FR', '2025');
        expect(await earnedIncomeService.removeLine(line.id)).toEqual({ success: true, value: null });
        expect(await earnedIncomeService.removeLine(line.id)).toEqual({ success: false, error: 'not_found' });
    });

    it('carries the former single figure over once, as a manual line of the year in course', () => {
        earnedIncomeService.migrateLegacy('FR', '2026', 42000);
        earnedIncomeService.migrateLegacy('FR', '2026', 99999);
        const lines = earnedIncomeService.linesOf('FR', '2026');
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatchObject({ kind: 'other', amount: 42000, source: 'manual', label: '' });
    });

    it('does not carry a zero figure over', () => {
        earnedIncomeService.migrateLegacy('FR', '2026', 0);
        expect(earnedIncomeService.yearSummary('FR', '2026').known).toBe(false);
    });

    it('estimates the salaries of the year from the cash flow, by payer, for the tax year window', async () => {
        operations.list.mockResolvedValue([
            { merchantKey: 'acme', label: 'ACME', amount: 2000, excluded: false },
            { merchantKey: 'acme', label: 'ACME', amount: 2100, excluded: false },
            { merchantKey: 'shop', label: 'Petit job', amount: 800, excluded: false },
            { merchantKey: 'acme', label: 'ACME', amount: 500, excluded: true },
        ]);
        expect(await earnedIncomeService.estimateFromCashflow('UK', '2025-26')).toEqual([
            { label: 'ACME', amount: 4100, operations: 2 },
            { label: 'Petit job', amount: 800, operations: 1 },
        ]);
        expect(operations.list).toHaveBeenCalledWith({ start: '2025-04-06', end: '2026-04-06', categoryId: 'salary', direction: 'in', currency: 'GBP' });
    });
});
