/** The dated advice of the running tax year for the assistant (TGLA-402). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({ tips: vi.fn(), profile: vi.fn() }));
vi.mock('../../../../../src/services/tax/taxOptimizationService', () => ({ taxOptimizationService: { currentTips: services.tips } }));
vi.mock('../../../../../src/services/ai/tools/fiscalTools', async original => ({ ...(await original<object>()), userFiscalProfile: services.profile }));

import i18n from 'i18next';
import en from '../../../../../locales/en/tax.json';
import { getYearTaxTipsTool } from '../../../../../src/services/ai/tools/yearTipTools';

const context = { language: 'en' } as never;

beforeEach(async () => {
    await i18n.init({ lng: 'en', resources: { en: { tax: en } } });
    services.profile.mockReset().mockResolvedValue({ jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1 } } });
    services.tips.mockReset().mockResolvedValue({ taxYear: '2026', currency: 'EUR', levers: [{
        id: 'frStudentExemption', category: 'income', status: 'check', detailKey: 'room', params: { job: 5_470, age: 25, training: 21_876, earned: 4_000, room: 1_470, over: 0 }, when: { kind: 'before', date: '2026-12-31' }, officialUrl: 'https://x.test',
    }] });
});

describe('get_year_tax_tips', () => {
    it('gives each tip with its date, in the words of the page', async () => {
        expect(getYearTaxTipsTool.requiresConfirmation).toBeFalsy();
        const result = await getYearTaxTipsTool.execute({}, context) as { taxYear: string; tips: Array<Record<string, unknown>> };
        expect(result.taxYear).toBe('2026');
        expect(result.tips).toEqual([expect.objectContaining({ timing: 'before', date: '2026-12-31', forYou: expect.stringContaining('€1,470'), officialUrl: 'https://x.test' })]);
    });

    it('asks for the profile first', async () => {
        services.profile.mockResolvedValue(undefined);
        expect(await getYearTaxTipsTool.execute({}, context)).toMatchObject({ success: false, error: 'profile_missing' });
    });
});
