/** « What if… » for the assistant (TGLA-400): the figures and the sentences of the page, and nothing kept. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({ simulate: vi.fn(), profile: vi.fn() }));
vi.mock('../../../../../src/services/tax/whatIf/whatIfService', () => ({ whatIfService: { simulate: services.simulate } }));
vi.mock('../../../../../src/services/preferencesService', async original => ({ ...(await original<object>()) }));
vi.mock('../../../../../src/services/ai/tools/fiscalTools', async original => ({ ...(await original<object>()), userFiscalProfile: services.profile }));

import i18n from 'i18next';
import en from '../../../../../locales/en/tax.json';
import { simulateLifeEventTool } from '../../../../../src/services/ai/tools/whatIfTools';

const FR = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1 } } };

beforeEach(async () => {
    await i18n.init({ lng: 'en', resources: { en: { tax: en } } });
    services.profile.mockReset().mockResolvedValue(FR);
    services.simulate.mockReset().mockResolvedValue({
        status: 'done', kind: 'child', taxYear: '2026', currency: 'EUR', before: 3_000, after: 1_800, gain: 1_200, officialUrl: 'https://www.service-public.gouv.fr/x',
        facts: [{ key: 'shares', params: { sharesBefore: 2, sharesAfter: 2.5 } }],
    });
});

describe('simulate_life_event', () => {
    it('reads, and never waits for an approval', () => {
        expect(simulateLifeEventTool.requiresConfirmation).toBe(false);
    });

    it('answers in the words of the page', async () => {
        const result = await simulateLifeEventTool.execute({ event: 'child', children: 1, taxYear: '2026' }, { language: 'en' } as never);
        expect(services.simulate).toHaveBeenCalledWith('2026', FR, { kind: 'child', children: 1 });
        expect(result).toMatchObject({ taxYear: '2026', taxBefore: 3_000, taxAfter: 1_800, gainOverTheYear: 1_200, saved: false });
        expect((result as { explanations: string[] }).explanations[0]).toContain('from 2 to 2.5 shares');
    });

    it('says what is missing', async () => {
        services.simulate.mockResolvedValue({ status: 'blocked', reason: 'partnerIncomeMissing' });
        expect(await simulateLifeEventTool.execute({ event: 'union', taxYear: '2026' }, { language: 'en' } as never)).toMatchObject({ success: false, error: 'partnerIncomeMissing', message: expect.stringContaining("other person's income") });
        services.profile.mockResolvedValue(undefined);
        expect(await simulateLifeEventTool.execute({ event: 'union' }, {} as never)).toMatchObject({ success: false, error: 'profile_missing' });
    });
});
