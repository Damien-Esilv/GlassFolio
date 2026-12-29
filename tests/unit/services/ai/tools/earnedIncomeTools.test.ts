/**
 * Earned income tools (TGLA-374): reading a year for the assistant and MCP clients, setting it only with approval.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/repositories', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/repositories')>();
    return { ...actual, userRepository: { ...actual.userRepository, getUser: vi.fn().mockResolvedValue({ preferences: { fiscalProfile: { jurisdiction: 'FR', fiscalShares: 1 } } }) } };
});
const operations = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../../../src/services/cashflow/cashflowService', () => ({ cashflowService: { listOperations: operations.list } }));

import { listEarnedIncomeTool, setEarnedIncomeTool } from '../../../../../src/services/ai/tools/earnedIncomeTools';
import { EARNED_INCOME_STORAGE_KEY } from '../../../../../src/services/tax/income/earnedIncomeService';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../../src/services/tax/household/householdService';
import { emptyHouseholdYear, PARTNER_ID } from '../../../../../src/services/tax/household/household';
import { appStorage } from '../../../../../src/services/storage/appStorage';

describe('earned income AI tools', () => {
    beforeEach(() => {
        appStorage.setItem(EARNED_INCOME_STORAGE_KEY, JSON.stringify({ version: 1, lines: [], actualExpenses: {}, legacyMigrated: true }));
        operations.list.mockReset();
        operations.list.mockResolvedValue([{ merchantKey: 'acme', label: 'ACME SAS', amount: 3250, excluded: false }]);
    });

    it('waits for approval before changing anything', () => {
        expect(setEarnedIncomeTool.requiresConfirmation).toBe(true);
        expect(listEarnedIncomeTool.requiresConfirmation).toBeFalsy();
    });

    it('says an empty year is unknown and gives the cash flow estimate', async () => {
        const result = await listEarnedIncomeTool.execute({ taxYear: '2025' });
        expect(result).toMatchObject({ success: true, jurisdiction: 'FR', taxYear: '2025', currency: 'EUR', known: false, lines: [], cashflowEstimate: [{ label: 'ACME SAS', amount: 3250, operations: 1 }] });
    });

    it('replaces or adds the lines of a year, with actual costs', async () => {
        expect(await setEarnedIncomeTool.execute({ taxYear: '2025', mode: 'replace', lines: [{ kind: 'salary', label: 'ACME SAS', amount: 30000, source: 'payslip', taxWithheld: 2100 }], actualExpenses: 4000 }))
            .toEqual({ success: true, taxYear: '2025', saved: 1 });
        await setEarnedIncomeTool.execute({ taxYear: '2025', mode: 'add', lines: [{ kind: 'pension', label: 'Caisse', amount: 2000 }] });
        const result = await listEarnedIncomeTool.execute({ taxYear: '2025' });
        expect(result).toMatchObject({ known: true, estimated: false, total: 32000, actualExpenses: 4000 });
        expect(result.lines?.map(line => [line.label, line.source])).toEqual([['ACME SAS', 'payslip'], ['Caisse', 'manual']]);
    });

    it('refuses a negative amount without saving anything', async () => {
        expect(await setEarnedIncomeTool.execute({ taxYear: '2025', mode: 'replace', lines: [{ kind: 'salary', label: 'X', amount: -5 }] })).toEqual({ success: false, error: 'invalid_amount' });
        expect((await listEarnedIncomeTool.execute({ taxYear: '2025' })).known).toBe(false);
    });

    it('totals the people of the return only, and says who is not on it (TGLA-387)', async () => {
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Camille' }], years: { 'FR:2025': { ...emptyHouseholdYear(), status: 'divorced' } } }));
        await setEarnedIncomeTool.execute({ taxYear: '2025', mode: 'replace', lines: [{ kind: 'salary', label: 'ACME SAS', amount: 30000 }, { kind: 'salary', label: 'Mairie', amount: 25100, memberId: PARTNER_ID }] });
        const result = await listEarnedIncomeTool.execute({ taxYear: '2025' });
        expect(result.total).toBe(30000);
        expect(result.lines?.map(line => [line.label, line.notOnReturn ?? false])).toEqual([['ACME SAS', false], ['Mairie', true]]);
        appStorage.removeItem(HOUSEHOLD_STORAGE_KEY);
    });
});
