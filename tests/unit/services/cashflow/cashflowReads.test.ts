/**
 * The pages, the alerts and the assistant ask for the cash flow at the same time: it is worked out once, and again only
 * when something it depends on changes (TGLA-449).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../../src/services/db';
import { loadDemoData } from '../../../../src/services/demoData';
import { currencyService } from '../../../../src/services/currencyService';
import { cashflowService } from '../../../../src/services/cashflow/cashflowService';
import { detectTransfers } from '../../../../src/services/cashflow/categorizer';

vi.mock('../../../../src/services/cashflow/categorizer', async importOriginal => {
    const real = await importOriginal<typeof import('../../../../src/services/cashflow/categorizer')>();
    return { ...real, detectTransfers: vi.fn(real.detectTransfers) };
});

const timesWorkedOut = (): number => vi.mocked(detectTransfers).mock.calls.length;

describe('cash flow asked for by several screens', () => {
    beforeAll(loadDemoData);
    beforeEach(() => {
        vi.spyOn(currencyService, 'getExchangeRates').mockImplementation(async currencies => Object.fromEntries(currencies.map(code => [code, code === 'USD' ? 0.9 : 1])));
        // What another test left in memory: a change of the journal is enough to start afresh
        db.saveUnifiedTransactions([...db.getUnifiedTransactions()]);
        vi.mocked(detectTransfers).mockClear();
    });

    it('is worked out once for all of them', async () => {
        const [summary, operations, series, recurring] = await Promise.all([
            cashflowService.getSummary({ preset: 'month', currency: 'EUR' }),
            cashflowService.listOperations({ currency: 'EUR' }),
            cashflowService.getRecurringSeries('EUR'),
            cashflowService.listRecurring({ currency: 'EUR' }),
        ]);
        expect(operations.length).toBeGreaterThan(100);
        expect(summary.currency).toBe('EUR');
        expect(series.length).toBeGreaterThan(0);
        expect(recurring.items.length).toBeGreaterThan(0);
        expect(await cashflowService.listOperations({ currency: 'EUR' })).toEqual(operations);
        expect(timesWorkedOut()).toBe(1);
    });

    it('shows an operation as soon as it is recorded, with its category once it is chosen', async () => {
        const before = await cashflowService.listOperations({ currency: 'EUR' });
        const [account] = await cashflowService.listCashAccounts();
        const recorded = await cashflowService.recordManualOperation({ accountId: account.id, date: new Date().toISOString(), amount: -12.5, label: 'Marché du samedi' });
        if (!recorded.success) throw new Error(recorded.error);
        const listed = async (): Promise<string | undefined> => (await cashflowService.listOperations({ currency: 'EUR' })).find(op => op.id === recorded.value)?.categoryId;
        expect(await listed()).toBe('other_expense');
        expect((await cashflowService.listOperations({ currency: 'EUR' })).length).toBe(before.length + 1);

        await cashflowService.updateOperation(recorded.value, { categoryId: 'groceries' });
        expect(await listed()).toBe('groceries');
        await cashflowService.deleteOperation(recorded.value);
        expect(await listed()).toBeUndefined();
    });

    it('chooses the category of an operation without reading the journal and pairing its transfers again', async () => {
        const [operation] = await cashflowService.listOperations({ currency: 'EUR', uncategorizedOnly: true });
        await cashflowService.updateOperation(operation.id, { categoryId: 'leisure' });
        expect((await cashflowService.listOperations({ currency: 'EUR' })).find(({ id }) => id === operation.id)?.categoryId).toBe('leisure');
        expect(timesWorkedOut()).toBe(1);
    });

    it('asks for the rates of its own movements only, not of each coin or share of the journal', async () => {
        await cashflowService.listOperations({ currency: 'EUR' });
        const symbols = new Set(db.getUnifiedTransactions().map(row => row.assetSymbol));
        expect(symbols).toContain('BTC');
        const asked = vi.mocked(currencyService.getExchangeRates).mock.calls.flatMap(([currencies]) => currencies);
        expect(asked).toContain('EUR');
        expect(asked).not.toContain('BTC');
    });

    it('follows the currency and the rate of the day', async () => {
        const inEuros = await cashflowService.listOperations({ currency: 'EUR' });
        vi.mocked(currencyService.getExchangeRates).mockImplementation(async currencies => Object.fromEntries(currencies.map(code => [code, 2])));
        const later = await cashflowService.listOperations({ currency: 'EUR' });
        expect(later[0].amount).toBeCloseTo(inEuros[0].originalAmount * 2, 2);
    });
});
