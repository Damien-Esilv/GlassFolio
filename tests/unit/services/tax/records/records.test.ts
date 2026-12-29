/** The papers to keep for a year (TGLA-403): those of the return prepared, each with how long to keep it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
vi.mock('../../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));

import frTax from '../../../../../locales/fr/tax.json';
import enTax from '../../../../../locales/en/tax.json';
import { db } from '../../../../../src/services/db';
import { declarationService } from '../../../../../src/services/tax/declaration/declarationService';
import { householdService } from '../../../../../src/services/tax/household/householdService';
import { earnedIncomeService } from '../../../../../src/services/tax/income/earnedIncomeService';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { recordsToKeep, type RecordToKeep } from '../../../../../src/services/tax/records/records';
import { taxReportService } from '../../../../../src/services/tax/taxReportService';
import type { FiscalProfile } from '../../../../../src/types/types.backend';
import { declarationContext, line, rental, salary, type ContextInput } from '../../../helpers/declarationContext';

const listOf = (input: ContextInput): RecordToKeep[] => {
    const context = declarationContext(input);
    const { declaration } = getJurisdiction(input.jurisdiction ?? 'FR');
    return recordsToKeep(declaration.records, declaration.build(context), context, []);
};
const byId = (list: readonly RecordToKeep[], id: string): RecordToKeep | undefined => list.find(item => item.id === id);

describe('in France', () => {
    it('keeps the payslips and the notice three years after the income year', () => {
        const list = listOf({ income: [salary(30_000)] });
        expect(byId(list, 'frPayslips')).toMatchObject({ term: 'standard', until: '2028-12-31' });
        expect(byId(list, 'frNotice')).toMatchObject({ until: '2028-12-31' });
        expect(byId(list, 'frDonations')).toBeUndefined();
        expect(byId(list, 'frEnrolment')).toBeUndefined();
    });

    it('names the paper of each amount declared', () => {
        const list = listOf({ income: [salary(30_000), salary(3_000, { nature: 'student_job' })], answers: { amounts: { donations: 100, home_services: 400, childcare_child_1: 900, retirement_savings: 500, actual_expenses: 5_000 }, keepApp: [], choices: {} } });
        for (const id of ['frDonations', 'frHomeServices', 'frChildcare', 'frRetirement', 'frExpenses', 'frEnrolment']) expect(byId(list, id), id).toBeDefined();
    });

    it('names the banks, and keeps the purchase orders until the sale', () => {
        const list = listOf({ lines: [line('2DC', 120), line('3VG', 500, 'broker-account', { kind: 'disposal' } as never)] });
        expect(byId(list, 'frStatements')).toMatchObject({ names: ['Courtier Paris'] });
        expect(byId(list, 'frPurchases')).toMatchObject({ term: 'sale' });
        expect(byId(list, 'frPurchases')?.until).toBeUndefined();
    });

    it('keeps the books of a furnished let at actual costs for six years, and a bare let for three', () => {
        const real = listOf({ rentals: [rental({ kind: 'longTerm', amounts: { rents: 9_000, repairs: 2_000 } as never })], answers: { amounts: {}, keepApp: [], choices: { furnished: 'real' } } });
        expect(byId(real, 'frFurnished')).toMatchObject({ term: 'business', until: '2031-12-31', names: ['Studio'] });
        expect(byId(listOf({ rentals: [rental({ amounts: { rents: 9_000 } as never })] }), 'frRental')).toMatchObject({ term: 'standard', until: '2028-12-31', names: ['Studio'] });
    });

    it('keeps the proof of losses until they are used', () => {
        const context = declarationContext({});
        const { declaration } = getJurisdiction('FR');
        const list = recordsToKeep(declaration.records, declaration.build(context), { ...context, report: { ...context.report, carryforwards: [{ fromYear: '2025', amount: 300 }] } }, ['frLosses']);
        expect(byId(list, 'frLosses')).toMatchObject({ term: 'losses', kept: true });
    });
});

describe('in the United Kingdom', () => {
    it('keeps an employee papers until the second 31 January, a landlord ones five years after the deadline', () => {
        const list = listOf({ jurisdiction: 'UK', income: [salary(30_000)], rentals: [rental({ jurisdiction: 'UK', taxYear: '2025-26', amounts: { rents: 9_000 } as never })] });
        expect(byId(list, 'ukP60')).toMatchObject({ term: 'standard', until: '2028-01-31' });
        expect(byId(list, 'ukProperty')).toMatchObject({ term: 'business', until: '2032-01-31' });
        expect(byId(list, 'ukCalculation')).toBeDefined();
    });
});

describe('texts', () => {
    it('has a title and a reason in both languages for every paper', () => {
        const ids = (['FR', 'UK'] as const).flatMap(id => getJurisdiction(id).declaration.records.rules.map(rule => rule.id));
        expect(new Set(ids).size).toBe(ids.length);
        for (const [language, texts] of Object.entries({ fr: frTax, en: enTax })) {
            const items = (texts as unknown as { records: { items: Record<string, { title: string; why: string }> } }).records.items;
            expect(Object.keys(items).sort(), language).toEqual([...ids].sort());
            for (const id of ids) expect(items[id].title && items[id].why, `${language} ${id}`).toBeTruthy();
        }
    });
});

describe('ticking a paper', () => {
    const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } } as FiscalProfile;
    beforeEach(async () => {
        localStorage.clear();
        taxReportService.clearCache();
        for (const read of ['getUnifiedTransactions', 'getAccounts', 'getInstitutes', 'getInstruments'] as const) vi.spyOn(db, read).mockReturnValue([]);
        await householdService.save('FR', '2025', { members: [], year: { status: 'single', filing: 'own', birthDate: '1990-01-01', dependants: [] } });
        await earnedIncomeService.addLine({ jurisdiction: 'FR', taxYear: '2025', kind: 'salary', label: 'Job', amount: 30_000, source: 'manual' });
    });
    const kept = async (): Promise<string[]> => (await declarationService.load('2025', FR)).records.filter(item => item.kept).map(({ id }) => id);

    it('remembers it, and changes nothing in the return', async () => {
        const before = await declarationService.load('2025', FR);
        await declarationService.keepRecord('FR', '2025', 'frPayslips', true);
        const after = await declarationService.load('2025', FR);
        expect(await kept()).toEqual(['frPayslips']);
        expect(after.progress.state).toBe(before.progress.state);
        expect(after.declaration.tax.total).toBe(before.declaration.tax.total);
        await declarationService.keepRecord('FR', '2025', 'frPayslips', false);
        expect(await kept()).toEqual([]);
    });

    it('refuses an unknown paper', async () => {
        expect(await declarationService.keepRecord('FR', '2025', 'ukP60', true)).toBe(false);
    });
});
