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
import { debtCurve, debtRatio, liabilityService, monthlyPayments, simulateEarlyRepayment, type LiabilityInput } from '../../../../src/services/liabilities/liabilityService';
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
        expect(summary.linkedEquity).toEqual([{ instrumentId: 'inst-flat', assetValue: 300000, debt: 99695.4, equity: 200304.6, borrowed: 100000, repaidShare: 0.003 }]);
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

describe('loan analysis (TGLA-291)', () => {
    beforeEach(() => { localStorage.clear(); db.saveLiabilities([]); });

    it('simulates an early repayment, rates the debt and draws the debt curve', async () => {
        const created = await liabilityService.create({ ...home, share: 1 });
        if (!created.success) throw new Error('create');
        const simulation = simulateEarlyRepayment(created.value, 30000, '2026-12-04', 'reduce_duration');
        expect(simulation.penalty).toBe(450);
        expect(simulation.netGain).toBe(Math.round((simulation.interestSaved - 450) * 100) / 100);
        expect(simulation.endDateAfter < simulation.endDateBefore).toBe(true);

        const overviews = await liabilityService.list();
        expect(debtRatio(overviews, 0)).toBeNull();
        expect(debtRatio(overviews, 4000)).toBeGreaterThan(0);

        const curve = debtCurve([created.value], '2025-01-15', 240);
        expect(curve[0].debt).toBe(200000);
        expect(curve[240].debt).toBe(0);
    });

    it('shows payments, debt ratio and curve in the display currency', async () => {
        const created = await liabilityService.create({ ...home, share: 1 });
        if (!created.success) throw new Error('create');
        const overviews = await liabilityService.list();
        const half = (amount: number, currency: string): number => (currency === 'EUR' ? amount / 2 : amount);
        expect(monthlyPayments(overviews, half)).toBeCloseTo(monthlyPayments(overviews) / 2, 2);
        expect(debtRatio(overviews, 4000, half)).toBeCloseTo((debtRatio(overviews, 4000) ?? 0) / 2, 0);
        expect(debtCurve([created.value], '2025-01-15', 1, half)[0].debt).toBe(100000);
    });

    it('keeps the monthly income for the debt ratio', async () => {
        await liabilityService.setMonthlyIncome(3500);
        expect(await liabilityService.getMonthlyIncome()).toBe(3500);
        await liabilityService.setMonthlyIncome(-1);
        expect(await liabilityService.getMonthlyIncome()).toBeNull();
    });
});

describe('repaid share and rate watch (TGLA-300)', () => {
    it('goes from 0 while all is due to 1 once repaid, and stays within bounds', async () => {
        const { repaidShareOf } = await import('../../../../src/services/liabilities/liabilityService');
        expect(repaidShareOf(100000, 100000)).toBe(0);
        expect(repaidShareOf(100000, 25000)).toBe(0.75);
        expect(repaidShareOf(100000, 0)).toBe(1);
        expect(repaidShareOf(100000, 120000)).toBe(0);
        expect(repaidShareOf(0, 0)).toBe(0);
    });

    it('keys the renegotiation notification by loan and market month, so a closed one waits for a new rate', async () => {
        const { renegotiationKey } = await import('../../../../src/services/liabilities/liabilityAlerts');
        expect(renegotiationKey('liab-1', '2026-10')).toBe('liability-renegotiation-liab-1-2026-10');
        expect(renegotiationKey('liab-1', '2026-11')).not.toBe(renegotiationKey('liab-1', '2026-10'));
    });
});
