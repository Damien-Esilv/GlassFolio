/** The tax notice compared by the assistant (TGLA-401): the sentences of the page, and no figure kept. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({ check: vi.fn(), profile: vi.fn() }));
vi.mock('../../../../../src/services/tax/notice/noticeService', () => ({ noticeService: { check: services.check } }));
vi.mock('../../../../../src/services/ai/tools/fiscalTools', async original => ({ ...(await original<object>()), userFiscalProfile: services.profile }));

import i18n from 'i18next';
import en from '../../../../../locales/en/tax.json';
import { compareTaxNoticeTool } from '../../../../../src/services/ai/tools/noticeTools';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1 } } };
const context = { language: 'en' } as never;

beforeEach(async () => {
    await i18n.init({ lng: 'en', resources: { en: { tax: en } } });
    services.profile.mockReset().mockResolvedValue(FR);
    services.check.mockReset().mockResolvedValue({
        status: 'done', kind: 'fr_assessment', verdict: 'more', gap: 198,
        lines: [{ figure: 'incomeTax', app: 8_104, notice: 8_302, gap: 198, same: false }],
        reasons: [{ key: 'incomeMore', params: { amount: 660 }, tone: 'warning' }],
        remedies: [{ key: 'frClaim', until: '2028-12-31', url: 'https://www.service-public.gouv.fr/x' }],
    });
});

describe('compare_tax_notice', () => {
    it('reads, and never waits for an approval', () => {
        expect(compareTaxNoticeTool.requiresConfirmation).toBe(false);
    });

    it('compares the figures given, without keeping them, in the words of the page', async () => {
        const result = await compareTaxNoticeTool.execute({ taxYear: '2025', incomeTax: 8_302 }, context) as Record<string, unknown>;
        expect(services.check).toHaveBeenCalledWith('2025', FR, { figures: { incomeTax: 8_302 } });
        expect(result).toMatchObject({ taxYear: '2025', verdict: 'more', gap: 198, saved: false, lines: [{ line: 'Net income tax', app: 8_104, document: 8_302, same: false }] });
        expect(result.reasons).toEqual([expect.stringContaining('660')]);
        expect(result.whatToDo).toEqual([{ text: expect.stringContaining('2028'), url: 'https://www.service-public.gouv.fr/x' }]);
    });

    it('counts the estimates in a proper sentence', async () => {
        services.check.mockResolvedValue({ status: 'done', kind: 'fr_assessment', verdict: 'other', gap: 0, lines: [], reasons: [{ key: 'estimates', params: { count: 1 }, tone: 'info' }, { key: 'estimates', params: { count: 3 }, tone: 'info' }], remedies: [] });
        const { reasons } = await compareTaxNoticeTool.execute({ taxYear: '2025', incomeTax: 1 }, context) as { reasons: string[] };
        expect(reasons).toEqual([expect.stringContaining('One amount'), expect.stringContaining('3 amounts')]);
    });

    it('uses the notice already saved when no figure is given', async () => {
        await compareTaxNoticeTool.execute({ taxYear: '2025' }, context);
        expect(services.check).toHaveBeenCalledWith('2025', FR, {});
    });

    it('says what is missing', async () => {
        services.check.mockResolvedValue({ status: 'none' });
        expect(await compareTaxNoticeTool.execute({ taxYear: '2025' }, context)).toMatchObject({ success: false, error: 'notice_missing' });
        services.check.mockResolvedValue({ status: 'incomplete' });
        expect(await compareTaxNoticeTool.execute({ taxYear: '2025', incomeTax: 1 }, context)).toMatchObject({ success: false, error: 'income_missing' });
        services.profile.mockResolvedValue(undefined);
        expect(await compareTaxNoticeTool.execute({}, context)).toMatchObject({ success: false, error: 'profile_missing' });
    });
});
