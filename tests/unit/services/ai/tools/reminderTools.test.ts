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
const RENEWED = {
    id: 'household:frGiftRenewed:main:kid:2026-06-01', key: 'frGiftRenewed', params: { date: '2011-06-01', years: 15, amount: 50_000, name: 'Lou' }, late: false, ahead: true,
    since: '2026-06-01', saving: 10_500, after: { count: 15, unit: 'years' }, tax: { before: 131_512, after: 116_512 },
};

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

    it('tell what a date of an estate is worth, and since when', async () => {
        services.list.mockResolvedValue([RENEWED]);
        const { reminders } = await listTaxRemindersTool.execute({}, context) as { reminders: Array<Record<string, unknown>> };
        expect(reminders).toEqual([{
            id: RENEWED.id, title: 'Tax-free gift for Lou: possible again', what: expect.stringContaining('€50,000 can be given again without tax'), since: '2026-06-01', late: false,
            worth: ['Possible saving: €10,500, which counts after 15 years', 'Tax if a death happens: €131,512 before that date, €116,512 after it'],
        }]);
    });

    it('are only marked as done with the user agreement, named in plain words', async () => {
        expect(completeTaxReminderTool.requiresConfirmation).toBe(true);
        const previewOf = (reminderId: string) => completeTaxReminderTool.preview?.({ reminderId }, context);
        expect(await previewOf('frUnion:2026-06-01')).toEqual([{ label: 'Reminder', values: ['Report your marriage or civil partnership', expect.stringContaining('June 1, 2026')] }]);
        services.list.mockResolvedValue([RENEWED]);
        expect(await previewOf(RENEWED.id)).toEqual([{ label: 'Reminder', values: ['Tax-free gift for Lou: possible again', expect.stringContaining('June 1, 2011')] }]);
        // Unknown: the tool will refuse it, and the user sees what was asked
        expect(await previewOf('x')).toEqual([{ label: 'Reminder', values: ['x'] }]);
        expect(await completeTaxReminderTool.execute({ reminderId: 'frUnion:2026-06-01' }, context)).toEqual({ success: true });
        services.complete.mockResolvedValue(false);
        expect(await completeTaxReminderTool.execute({ reminderId: 'x' }, context)).toMatchObject({ success: false, error: 'reminder_not_found' });
    });
});
