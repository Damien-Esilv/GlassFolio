/** The advice of a return (Epic E59 — TGLA-388): what its own people hold, and nothing of the other one. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, FiscalProfile } from '../../../../src/types/types.backend';

const positions = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../../src/services/portfolioService', () => ({ portfolioService: { getPositions: positions.list } }));
vi.mock('../../../../src/services/liabilities/liabilityService', () => ({ liabilityService: { list: () => Promise.resolve([]) } }));

import { db } from '../../../../src/services/db';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../src/services/tax/household/householdService';
import { emptyHouseholdYear, JOINT_ID, PARTNER_ID, SELF_ID } from '../../../../src/services/tax/household/household';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { ESTATE_STORAGE_KEY } from '../../../../src/services/tax/estate/estateService';
import { taxOptimizationService } from '../../../../src/services/tax/taxOptimizationService';
import type { ReturnScope } from '../../../../src/services/tax/taxReportService';
import { forgetDerived } from '../../../../src/services/storage/derived';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } } } as FiscalProfile;
const account = (id: string, wrapperType: Account['wrapperType'], holderId?: string): Account =>
    ({ id, ownerId: 'u', instituteId: 'i', name: id, type: 'brokerage', defaultCurrency: 'EUR', wrapperType, openedAt: '2024-01-10', ...(holderId ? { holderId } : {}) } as unknown as Account);
const holding = (accountId: string, value: string): object => ({ symbol: accountId, name: accountId, accountId, marketValue: value, unrealizedPL: '0', currency: 'EUR', type: 'Stock' });
const advice = async (scope?: ReturnScope): Promise<{ statusOf: (id: string) => string | undefined; wrappers: readonly string[] }> => {
    const { levers, holdings } = await taxOptimizationService.getLevers('2025', FR, scope);
    return { statusOf: id => levers.find(lever => lever.id === id)?.status, wrappers: holdings.wrappers };
};

describe('taxOptimizationService', () => {
    beforeEach(() => {
        forgetDerived();
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({
            version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Alex' }], years: { 'FR:2025': { ...emptyHouseholdYear(), cohabiting: true, partnerStudying: true } },
        }));
        vi.spyOn(db, 'getAccounts').mockReturnValue([account('pea', 'PEA'), account('cto', 'CTO', PARTNER_ID)]);
        vi.spyOn(db, 'getInstruments').mockReturnValue([]);
        vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([]);
        positions.list.mockResolvedValue([holding('pea', '5000'), holding('cto', '800')]);
    });
    afterEach(() => {
        appStorage.removeItem(HOUSEHOLD_STORAGE_KEY);
        vi.restoreAllMocks();
    });

    it("leaves a partner's accounts out of the user's own return", async () => {
        const own = await advice();
        expect(own.wrappers).toEqual(['PEA']);
        expect(own.statusOf('frPeaClock')).toBeDefined();
        expect(own.statusOf('frStudentExemption')).toBe('info');
        expect((await advice({ members: [SELF_ID, PARTNER_ID], household: null })).wrappers).toEqual(['PEA', 'CTO']);
    });

    it('counts half of a joint account on the return of one of its holders', async () => {
        vi.spyOn(db, 'getAccounts').mockReturnValue([account('ours', 'CTO', JOINT_ID)]);
        positions.list.mockResolvedValue([{ ...holding('ours', '5000'), unrealizedPL: '-2000' }]);
        const loss = async (members: string[]): Promise<unknown> => (await taxOptimizationService.getLevers('2025', FR, { members, household: null })).levers.find(({ id }) => id === 'frHarvestLosses')?.params?.losses;
        expect([await loss([SELF_ID, PARTNER_ID]), await loss([SELF_ID])]).toEqual([2_000, 1_000]);
    });

    it('works out the estate of the household, for the year that is running and the user only', async () => {
        const year = String(new Date().getFullYear());
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({
            version: 1, members: [{ id: 'kid', relation: 'child', name: 'Lou' }], years: { [`FR:${year}`]: { ...emptyHouseholdYear(), dependants: [{ memberId: 'kid', care: 'full' }] } },
        }));
        positions.list.mockResolvedValue([holding('pea', '300000')]);
        const plan = async (taxYear: string, scope?: ReturnScope): Promise<object | undefined> => (await taxOptimizationService.getLevers(taxYear, FR, scope)).levers.find(({ id }) => id === 'frEstatePlan');
        const own = await plan(year);
        // 300 000 € and 5 % of furniture, less the funeral, for one child
        expect(own).toMatchObject({ status: 'check', params: { tax: 40_894 } });
        expect((own as { params: { saving: number } }).params.saving).toBeGreaterThan(20_000);
        // A year that is over, or someone else's return, says nothing of it
        expect(await plan('2025')).toMatchObject({ status: 'info' });
        expect(await plan(year, { members: [SELF_ID], household: null })).toMatchObject({ status: 'info' });
        appStorage.setItem(ESTATE_STORAGE_KEY, 'not json');
        expect(await plan(year)).toMatchObject({ status: 'check' });
        appStorage.removeItem(ESTATE_STORAGE_KEY);
    });

    it("speaks of the partner's accounts and studies on their return", async () => {
        const theirs = await advice({ main: PARTNER_ID, members: [PARTNER_ID], household: { ...emptyHouseholdYear(), studying: true } });
        expect(theirs.wrappers).toEqual(['CTO']);
        expect(theirs.statusOf('frOpenPea')).toBe('check');
        expect(theirs.statusOf('frPeaClock')).toBeUndefined();
        expect(theirs.statusOf('frStudentExemption')).toBe('check');
    });
});
