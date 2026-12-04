import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../../src/services/currencyService', () => ({
    currencyService: {
        getExchangeRates: async () => ({}),
        convertAmount: (amount: number) => amount,
    },
}));

import { db } from '../../../../src/services/db';
import { liabilityService, type LiabilityInput } from '../../../../src/services/liabilities/liabilityService';
import { createLiabilityTool, recordLiabilityEventTool, simulateEarlyRepaymentTool, listLiabilitiesTool } from '../../../../src/services/ai/tools/liabilityTools';

const home: LiabilityInput = { name: 'Home', kind: 'amortizing', currency: 'EUR', principal: 200000, annualRate: 3, startDate: '2025-01-15', durationMonths: 240, share: 0.5, linkedInstrumentId: 'inst-flat' };

describe('liability service (TGLA-034, TGLA-289)', () => {
    beforeEach(() => {
        localStorage.clear();
        db.saveLiabilities([]);
        db.savePositions([{ id: 'p1', instrumentId: 'inst-flat', symbol: 'FLAT', marketValue: 300000, currency: 'EUR' } as never]);
    });

    it('stores a loan under glassfolio_liabilities and refuses bad terms', async () => {
        const created = await liabilityService.create(home);
        expect(created.success).toBe(true);
        expect(localStorage.getItem('glassfolio_liabilities')).toContain('Home');
        expect(await liabilityService.create({ ...home, principal: -1 })).toEqual({ success: false, error: 'invalid_principal' });
        expect(await liabilityService.create({ ...home, share: 1.5 })).toEqual({ success: false, error: 'invalid_share' });
        expect(await liabilityService.create({ ...home, durationMonths: 0 })).toEqual({ success: false, error: 'invalid_duration' });
    });

    it('counts the user\'s share of the capital due in net worth and per linked asset', async () => {
        await liabilityService.create(home);
        const summary = await liabilityService.getNetWorth('EUR', '2025-02-20');
        expect(summary.totalAssets).toBe(300000);
        expect(summary.totalLiabilities).toBe(99695.4);
        expect(summary.netWorth).toBe(200304.6);
        expect(summary.linkedEquity).toEqual([{ instrumentId: 'inst-flat', assetValue: 300000, debt: 99695.4, equity: 200304.6 }]);
    });

    it('adds a dated event and removes the loan', async () => {
        const created = await liabilityService.create(home);
        if (!created.success) throw new Error('create');
        expect((await liabilityService.addEvent(created.value.id, { date: '2026-01-01', type: 'rate', annualRate: -2 })).success).toBe(false);
        const changed = await liabilityService.addEvent(created.value.id, { date: '2026-01-01', type: 'rate', annualRate: 2 });
        expect(changed.success && changed.value.events).toHaveLength(1);
        expect((await liabilityService.remove(created.value.id)).success).toBe(true);
        expect(db.getLiabilities()).toHaveLength(0);
    });

    it('is reset with the account data', async () => {
        await liabilityService.create(home);
        db.resetAccountDataToZero();
        expect(db.getLiabilities()).toEqual([]);
    });
});

describe('liability AI tools (TGLA-292)', () => {
    beforeEach(() => { localStorage.clear(); db.saveLiabilities([]); });

    it('ask for confirmation before writing', () => {
        expect(createLiabilityTool.requiresConfirmation).toBe(true);
        expect(recordLiabilityEventTool.requiresConfirmation).toBe(true);
        expect(listLiabilitiesTool.requiresConfirmation).toBeFalsy();
    });

    it('create, change and simulate', async () => {
        const created = await createLiabilityTool.execute({ name: 'Car', principal: 20000, annualRate: 5, startDate: '2025-01-01', durationMonths: 48 }, {});
        expect(created.success).toBe(true);
        const id = created.liabilityId as string;
        expect((await recordLiabilityEventTool.execute({ liabilityId: id, date: '2026-01-01', type: 'rate', annualRate: 4 }, {})).success).toBe(true);
        const simulation = await simulateEarlyRepaymentTool.execute({ liabilityId: id, amount: 5000, date: '2026-06-01' }, {}) as { interestSaved: number; penalty: number };
        expect(simulation.interestSaved).toBeGreaterThan(0);
        expect(simulation.penalty).toBeGreaterThan(0);
        expect((await listLiabilitiesTool.execute({}, {}))).toHaveLength(1);
    });
});
