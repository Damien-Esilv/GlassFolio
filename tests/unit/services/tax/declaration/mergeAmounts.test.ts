/** Which figure goes in a box when several sources give one (Epic E58 — TGLA-380). */
import { describe, expect, it } from 'vitest';
import { mergeAmounts, type AppAmount } from '../../../../../src/services/tax/declaration/declaration';
import type { TaxDocument } from '../../../../../src/services/tax/documents/taxDocumentService';

const doc = (over: Partial<TaxDocument>): TaxDocument => ({ id: over.issuer ?? 'd', jurisdiction: 'FR', taxYear: '2025', kind: 'fr_ifu', issuer: 'Banque', amounts: {}, savedAt: '', ...over });
const app: AppAmount[] = [
    { concept: 'dividends_with_allowance', amount: 100, instituteId: 'a' },
    { concept: 'dividends_with_allowance', amount: 40, instituteId: 'b' },
    { concept: 'donations', amount: 250, estimated: true },
];
const merge = (over: Partial<Parameters<typeof mergeAmounts>[0]> = {}) => {
    const amounts = mergeAmounts({ app, documents: [], manual: {}, keepApp: [], ...over });
    return Object.fromEntries(amounts.map(({ concept, ...rest }) => [concept, rest]));
};

describe('mergeAmounts', () => {
    it('keeps the figures of the app, and says which ones are estimates', () => {
        expect(merge()).toEqual({ dividends_with_allowance: { amount: 140, source: 'app' }, donations: { amount: 250, source: 'estimate' } });
    });

    it("replaces the figure of one institution by its statement's, and shows the gap", () => {
        expect(merge({ documents: [doc({ issuer: 'A', instituteId: 'a', amounts: { dividends_with_allowance: 112 } })] }).dividends_with_allowance)
            .toEqual({ amount: 152, source: 'document', app: 140, documents: ['A'] });
    });

    it('believes a statement that says zero, and leaves alone what it does not mention', () => {
        const amounts = merge({ documents: [doc({ issuer: 'A', instituteId: 'a', amounts: { dividends_with_allowance: 0, other_investment_income: 12 } })] });
        expect(amounts.dividends_with_allowance).toMatchObject({ amount: 40, app: 140 });
        expect(amounts.other_investment_income).toEqual({ amount: 12, source: 'document', documents: ['A'] });
    });

    it('adds the statement of a bank the app does not know', () => {
        expect(merge({ documents: [doc({ issuer: 'C', amounts: { dividends_with_allowance: 30 } })] }).dividends_with_allowance).toMatchObject({ amount: 170, documents: ['C'] });
    });

    it('never adds the pre-filled return: it is compared, and used only where nothing else is known', () => {
        const amounts = merge({ documents: [doc({ kind: 'fr_prefilled', issuer: '', amounts: { dividends_with_allowance: 112, salaries: 9_000 } })] });
        expect(amounts.dividends_with_allowance).toEqual({ amount: 140, source: 'app', prefilled: 112 });
        expect(amounts.salaries).toEqual({ amount: 9_000, source: 'document', prefilled: 9_000 });
    });

    it('puts what is typed first, and the figure of the app back when asked', () => {
        const documents = [doc({ issuer: 'A', instituteId: 'a', amounts: { dividends_with_allowance: 112 } })];
        expect(merge({ documents, manual: { dividends_with_allowance: 99 } }).dividends_with_allowance).toMatchObject({ amount: 99, source: 'manual', app: 140 });
        expect(merge({ documents, keepApp: ['dividends_with_allowance'] }).dividends_with_allowance).toMatchObject({ amount: 140, source: 'app', documents: ['A'], statement: 152 });
    });

    it('nets the gain of a statement with the loss of another', () => {
        const amounts = merge({
            app: [{ concept: 'securities_net', amount: 500, instituteId: 'a' }, { concept: 'securities_net', amount: -80, instituteId: 'b' }],
            documents: [doc({ issuer: 'B', instituteId: 'b', amounts: { securities_net_loss: 95 } })],
            signed: { concept: 'securities_net', gain: 'securities_net_gain', loss: 'securities_net_loss' },
        });
        expect(amounts).toEqual({ securities_net: { amount: 405, source: 'document', app: 420, documents: ['B'] } });
    });
});
