/** Tax reminders for the assistant (TGLA-404). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({ list: vi.fn(), complete: vi.fn(), profile: vi.fn() }));
vi.mock('../../../../../src/services/tax/reminders/reminderService', () => ({ taxReminderService: { list: services.list, complete: services.complete } }));
vi.mock('../../../../../src/services/ai/tools/fiscalTools', async original => ({ ...(await original<object>()), userFiscalProfile: services.profile }));

import i18n from 'i18next';
import aiTexts from '../../../../../locales/en/ai.json';
import en from '../../../../../locales/en/tax.json';
import { completeTaxReminderTool, listTaxRemindersTool } from '../../../../../src/services/ai/tools/reminderTools';

const context = { language: 'en' } as never;

beforeEach(async () => {
    await i18n.init({ lng: 'en', resources: { en: { tax: en, ai: aiTexts } } });
    services.profile.mockReset().mockResolvedValue({ jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1 } } });
    services.list.mockReset().mockResolvedValue([{ id: 'frUnion:2026-06-01', key: 'frUnion', params: { date: '2026-06-01' }, by: '2026-07-31', late: false, officialUrl: 'https://www.impots.gouv.fr/' }]);
    services.complete.mockReset().mockResolvedValue(true);
});

describe('tax reminders', () => {
    it('are listed in words, with their date', async () => {
        expect(listTaxRemindersTool.requiresConfirmation).toBeFalsy();
        const result = await listTaxRemindersTool.execute({}, context) as { reminders: Array<Record<string, unknown>> };
        expect(result.reminders).toEqual([expect.objectContaining({ id: 'frUnion:2026-06-01', title: 'Report your marriage or civil partnership', by: '2026-07-31', late: false })]);
        expect(String(result.reminders[0].what)).toContain('June 1, 2026');
    });

    it('are only marked as done with the user agreement, named in plain words', async () => {
        expect(completeTaxReminderTool.requiresConfirmation).toBe(true);
        expect(completeTaxReminderTool.preview?.({ reminderId: 'frUnion:2026-06-01' }, context)).toEqual([{ label: 'Reminder', values: ['Report your marriage or civil partnership'] }]);
        expect(await completeTaxReminderTool.execute({ reminderId: 'frUnion:2026-06-01' }, context)).toEqual({ success: true });
        services.complete.mockResolvedValue(false);
        expect(await completeTaxReminderTool.execute({ reminderId: 'x' }, context)).toMatchObject({ success: false, error: 'reminder_not_found' });
    });
});
