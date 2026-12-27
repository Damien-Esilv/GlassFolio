/** The tax notice beside the app's own calculation: the gap, then what explains it (TGLA-401). */
import { describe, expect, it } from 'vitest';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import { compareNotice, explainNotice, type NoticeFigures } from '../../../../../src/services/tax/notice/notice';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';

const app: NoticeFigures = { shares: 1, taxableIncome: 54_000, incomeTax: 8_104, socialContributions: 0, withheld: 7_900 };
const declaration = (over: Partial<Declaration> = {}): Declaration => ({ choices: [], amounts: [], tax: { lines: [], total: 8_104, alreadyPaid: [], balance: 0, marginalRate: 0.3 }, ...over }) as unknown as Declaration;
const amount = (concept: string, value: number, over: object = {}) => ({ concept, boxId: '7UF', formId: '2042', labelKey: 'x', kind: 'amount', step: 'charges', amount: value, source: 'manual', ...over });
const never = async (): Promise<NoticeFigures> => app;

describe('comparing', () => {
    it('lines up only what both know, and forgives rounding', () => {
        const { lines, verdict } = compareNotice(app, { incomeTax: 8_106, taxableIncome: 54_001, referenceIncome: 54_001 });
        expect(lines).toEqual([
            { figure: 'taxableIncome', app: 54_000, notice: 54_001, gap: 1, same: true },
            { figure: 'incomeTax', app: 8_104, notice: 8_106, gap: 2, same: true },
        ]);
        expect(verdict).toBe('same');
    });

    it('says which way the tax goes, or that something else differs', () => {
        expect(compareNotice(app, { incomeTax: 9_000 })).toMatchObject({ verdict: 'more', gap: 896 });
        expect(compareNotice(app, { incomeTax: 8_000 })).toMatchObject({ verdict: 'less', gap: -104 });
        expect(compareNotice(app, { incomeTax: 8_104, withheld: 6_000 })).toMatchObject({ verdict: 'other', gap: 0 });
        expect(compareNotice(app, { shares: 1.25, incomeTax: 8_104 }).lines[0].same).toBe(false);
        expect(compareNotice(app, {})).toMatchObject({ lines: [], verdict: 'none' });
    });
});

describe('explaining', () => {
    const reasonsFor = (notice: NoticeFigures, from = declaration(), without: (concept: string) => Promise<NoticeFigures> = never) => explainNotice({ declaration: from, app, notice, without });

    it('says nothing when the figures agree', async () => {
        expect(await reasonsFor({ incomeTax: 8_104 })).toEqual([]);
    });

    it('starts with the shares', async () => {
        expect((await reasonsFor({ shares: 1.5, incomeTax: 7_000 }))[0]).toEqual({ key: 'shares', params: { sharesBefore: 1, sharesAfter: 1.5 }, tone: 'warning' });
    });

    it('finds the option that gives exactly the tax of the notice', async () => {
        const choices = [{ id: 'investments', chosen: 'scale', best: 'scale', saving: 296, options: [{ value: 'flat', total: 8_400 }, { value: 'scale', total: 8_104 }] }];
        expect(await reasonsFor({ incomeTax: 8_400 }, declaration({ choices }))).toEqual([{ key: 'choice', params: { choice: 'investments', option: 'flat' }, tone: 'warning' }]);
        // An agreement with the parents is no option of this return
        expect((await reasonsFor({ incomeTax: 8_400 }, declaration({ choices: [{ ...choices[0], advisory: true }] }))).map(({ key }) => key)).toEqual(['taxOnly']);
    });

    it('finds the amount that is missing from the notice', async () => {
        const amounts = [amount('donations', 300), amount('salaries', 60_000), amount('gross_rents', 100, { derived: true }), amount('children', 2, { kind: 'count' })] as unknown as Declaration['amounts'];
        const asked: string[] = [];
        const without = async (concept: string): Promise<NoticeFigures> => {
            asked.push(concept);
            return concept === 'donations' ? { ...app, incomeTax: 8_302 } : { ...app, taxableIncome: 0, incomeTax: 0 };
        };
        expect(await reasonsFor({ taxableIncome: 54_000, incomeTax: 8_302 }, declaration({ amounts }), without)).toEqual([{ key: 'leftOut', params: { concept: 'donations', box: '7UF', labelKey: 'x', amount: 300 }, tone: 'warning' }]);
        expect(asked).toEqual(['donations', 'salaries']);
    });

    it('else says where to look: income, credits, withholding, estimates', async () => {
        expect(await reasonsFor({ taxableIncome: 56_000, incomeTax: 8_704 })).toEqual([{ key: 'incomeMore', params: { amount: 2_000 }, tone: 'warning' }]);
        expect((await reasonsFor({ taxableIncome: 50_000, incomeTax: 6_904 }))[0]).toEqual({ key: 'incomeLess', params: { amount: 4_000 }, tone: 'warning' });
        expect((await reasonsFor({ taxableIncome: 54_000, incomeTax: 9_000 }))[0].key).toBe('taxOnly');
        expect(await reasonsFor({ incomeTax: 8_104, withheld: 7_000 })).toEqual([{ key: 'withheld', params: { app: 7_900, notice: 7_000 }, tone: 'warning' }]);
        const estimated = [amount('dividends', 10, { source: 'estimate' })] as unknown as Declaration['amounts'];
        expect((await reasonsFor({ incomeTax: 9_000 }, declaration({ amounts: estimated }))).at(-1)).toEqual({ key: 'estimates', params: { count: 1 }, tone: 'info' });
    });
});

describe('what to do when the notice is wrong', () => {
    const fr = getJurisdiction('FR').declaration.notice;
    const uk = getJurisdiction('UK').declaration.notice;

    it('France: online while the service is open, then a claim until the end of the second year', () => {
        expect(fr.remedies('fr_assessment', '2025', '2026-09-01')).toMatchObject([{ key: 'frCorrect', until: '2026-11-30' }]);
        expect(fr.remedies('fr_assessment', '2025', '2026-12-27')).toMatchObject([{ key: 'frClaim', until: '2028-12-31' }]);
        expect(fr.remedies('fr_assessment', '2025', '2029-01-01')).toMatchObject([{ key: 'tooLate' }]);
    });

    it('United Kingdom: amend within twelve months, then claim within four years; a P800 is settled with HMRC', () => {
        expect(uk.remedies('uk_sa302', '2024-25', '2026-12-27')).toMatchObject([{ key: 'ukAmend', until: '2027-01-31' }]);
        expect(uk.remedies('uk_sa302', '2024-25', '2027-02-01')).toMatchObject([{ key: 'ukRelief', until: '2029-04-05' }]);
        expect(uk.remedies('uk_sa302', '2024-25', '2029-04-06')).toMatchObject([{ key: 'tooLate' }]);
        expect(uk.remedies('uk_p800', '2024-25', '2026-12-27')).toMatchObject([{ key: 'ukContact' }]);
    });
});
