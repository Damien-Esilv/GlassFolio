/** What a changed rate does to a return: its total, and the steps already confirmed (TGLA-393). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
vi.mock('../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));

import type { FiscalProfile } from '../../../../src/types/types.backend';
import { db } from '../../../../src/services/db';
import { declarationService } from '../../../../src/services/tax/declaration/declarationService';
import { householdService } from '../../../../src/services/tax/household/householdService';
import { earnedIncomeService } from '../../../../src/services/tax/income/earnedIncomeService';
import { rateEffect } from '../../../../src/services/tax/rateEffect';
import { appliedChanges, writeRates } from '../../../../src/services/tax/registry/rateCorrections';
import { taxRateService } from '../../../../src/services/tax/registry/taxRateService';
import { taxReportService } from '../../../../src/services/tax/taxReportService';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } } as FiscalProfile;
const correct = (value: number, path = 'earnedIncome.salaryDeductionRate') => taxRateService.setRate({ jurisdiction: 'FR', taxYear: '2025', path, value, sourceUrl: 'https://www.legifrance.gouv.fr/x' });
const total = async () => (await declarationService.load('2025', FR)).declaration.tax.total;

beforeEach(async () => {
    localStorage.clear();
    taxReportService.clearCache();
    for (const read of ['getUnifiedTransactions', 'getAccounts', 'getInstitutes', 'getInstruments'] as const) vi.spyOn(db, read).mockReturnValue([]);
    await householdService.save('FR', '2025', { members: [], year: { status: 'single', filing: 'own', birthDate: '1990-01-01', dependants: [] } });
    await earnedIncomeService.addLine({ jurisdiction: 'FR', taxYear: '2025', kind: 'salary', label: 'Job', amount: 40_000, source: 'manual' });
});
afterEach(() => vi.restoreAllMocks());

describe('the effect of a changed rate', () => {
    it('compares the total with and without it, and leaves the rates in force as they are', async () => {
        const before = await total();
        await correct(0.12);
        const after = await total();
        expect(after).toBeLessThan(before);
        const [change] = taxRateService.changes('FR');
        expect(await rateEffect(change, FR)).toEqual({ without: before, with: after });
        expect(appliedChanges()).toHaveLength(1);
        expect(await total()).toBe(after);
    });

    it('says what a change still waiting for the user would do', async () => {
        const before = await total();
        await correct(0.12);
        const after = await total();
        const [change] = taxRateService.changes('FR');
        writeRates({ items: [{ ...change, id: 'official:FR:2025:earnedIncome.salaryDeductionRate', origin: 'official', state: 'proposed' }] });
        expect(await total()).toBe(before);
        expect(await rateEffect(taxRateService.changes('FR')[0], FR)).toEqual({ without: before, with: after });
        expect(await total()).toBe(before);
    });

    it('says nothing without a figure, or in another country than the one of the user', async () => {
        await correct(0.12);
        const [change] = taxRateService.changes('FR');
        expect(await rateEffect({ ...change, value: undefined }, FR)).toBeNull();
        expect(await rateEffect({ ...change, jurisdiction: 'UK' }, FR)).toBeNull();
        expect(await rateEffect(change, undefined)).toBeNull();
    });

    it('opens a confirmed step again when the rate changes its figures, and only then', async () => {
        for (const step of ['household', 'documents', 'income', 'charges', 'checks', 'best'] as const) await declarationService.confirm('2025', FR, step);
        const states = async () => Object.fromEntries((await declarationService.load('2025', FR)).progress.steps.map(({ id, status }) => [id, status]));
        const confirmed = await states();
        await correct(0.2, 'credits.donations.rate');
        expect(await states()).toEqual(confirmed);
        await correct(0.12);
        expect(Object.values(await states())).toContain('changed');
    });
});
