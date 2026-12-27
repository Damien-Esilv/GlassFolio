/** The notice of the year against the return the app prepared, for both countries (TGLA-401). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
vi.mock('../../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));

import type { FiscalProfile } from '../../../../../src/types/types.backend';
import { db } from '../../../../../src/services/db';
import { declarationService } from '../../../../../src/services/tax/declaration/declarationService';
import { taxDocumentService } from '../../../../../src/services/tax/documents/taxDocumentService';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { householdService } from '../../../../../src/services/tax/household/householdService';
import { earnedIncomeService } from '../../../../../src/services/tax/income/earnedIncomeService';
import { noticeService } from '../../../../../src/services/tax/notice/noticeService';
import { taxReportService } from '../../../../../src/services/tax/taxReportService';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, hasOpted2OP: false } } } as FiscalProfile;
const UK = { jurisdiction: 'UK', byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 } } } as FiscalProfile;

beforeEach(async () => {
    localStorage.clear();
    taxReportService.clearCache();
    for (const read of ['getUnifiedTransactions', 'getAccounts', 'getInstitutes', 'getInstruments'] as const) vi.spyOn(db, read).mockReturnValue([]);
    for (const [jurisdiction, taxYear, amount] of [['FR', '2025', 60_000], ['UK', '2025-26', 45_000]] as const) {
        await householdService.save(jurisdiction, taxYear, { members: [], year: { status: 'single', filing: 'own', birthDate: '1990-01-01', dependants: [] } });
        await earnedIncomeService.addLine({ jurisdiction, taxYear, kind: 'salary', label: 'Job', amount, taxWithheld: 5_000, source: 'manual' });
    }
});
afterEach(() => vi.restoreAllMocks());

const figures = async (profile: FiscalProfile, taxYear: string) => {
    const { declaration } = await declarationService.load(taxYear, profile);
    return getJurisdiction(declaration.jurisdiction).declaration.notice.figuresOf(declaration);
};

describe('checking a notice', () => {
    it('has nothing to compare without one', async () => {
        expect(await noticeService.check('2025', FR)).toEqual({ status: 'none' });
    });

    it('agrees with a notice worked out from the same figures', async () => {
        const facts = await figures(FR, '2025');
        expect(facts).toMatchObject({ shares: 1, taxableIncome: 54_000, incomeTax: 9_304, withheld: 5_000 });
        await taxDocumentService.save({ jurisdiction: 'FR', taxYear: '2025', kind: 'fr_assessment', issuer: '', amounts: {}, facts });
        expect(await noticeService.check('2025', FR)).toMatchObject({ status: 'done', kind: 'fr_assessment', verdict: 'same', reasons: [], remedies: [] });
    });

    it('finds the donation the notice forgot', async () => {
        const facts = await figures(FR, '2025');
        await declarationService.setAmount('FR', '2025', 'donations', 300);
        const check = await noticeService.check('2025', FR, { figures: { taxableIncome: facts.taxableIncome, incomeTax: facts.incomeTax }, today: '2026-09-01' });
        expect(check).toMatchObject({ status: 'done', verdict: 'more', gap: 198, reasons: [{ key: 'leftOut', params: { concept: 'donations', box: '7UF', amount: 300 } }], remedies: [{ key: 'frCorrect' }] });
        // Compared, never kept
        expect(taxDocumentService.ofYear('FR', '2025')).toEqual([]);
        expect((await declarationService.load('2025', FR)).answers.amounts).toEqual({ donations: 300 });
    });

    it("compares HMRC's calculation, National Insurance left aside", async () => {
        const facts = await figures(UK, '2025-26');
        expect(facts).toMatchObject({ taxableIncome: 32_430, incomeTax: 6_486, withheld: 5_000 });
        expect(facts.shares).toBeUndefined();
        const check = await noticeService.check('2025-26', UK, { figures: { taxableIncome: 34_430, incomeTax: 6_886 }, kind: 'uk_p800' });
        expect(check).toMatchObject({ status: 'done', verdict: 'more', gap: 400, reasons: [{ key: 'incomeMore', params: { amount: 2_000 } }], remedies: [{ key: 'ukContact' }] });
    });

    it('waits for the income of the year, and for a country', async () => {
        await householdService.save('FR', '2024', { members: [], year: { status: 'single', filing: 'own', dependants: [] } });
        expect(await noticeService.check('2024', FR, { figures: { incomeTax: 10 } })).toEqual({ status: 'incomplete' });
        expect(await noticeService.check('2025', undefined, { figures: { incomeTax: 10 } })).toEqual({ status: 'none' });
    });
});
