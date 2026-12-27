/** Tax reminders for the assistant and MCP clients (TGLA-404): the list of the tax page, and « done ». */
import { getJurisdiction } from '../../tax/jurisdictions';
import { taxReminderService } from '../../tax/reminders/reminderService';
import { reminderText } from '../../tax/reminders/reminderText';
import type { AIToolDefinition } from '../types';
import { declarationPreview } from './declarationPreview';
import { isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { translator, type ToolFailure } from './fiscalTools';

export const listTaxRemindersTool: AIToolDefinition<Record<string, never>, Record<string, unknown> | ToolFailure> = {
  name: 'list_tax_reminders',
  description:
    `List what the user has to do for their taxes by a date, from what they recorded: a marriage, separation, death or birth to report, a gift or estate to declare, a tax notice to compare, registering for or paying Self Assessment, advice that ends with the tax year. Each has its last day (by, absent when the law sets none), whether it is late, and the official page. The user does these steps on the official site: never say that GlassFolio did them. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: {} },
  requiresConfirmation: false,
  execute: async (_params, context) => {
    const target = await targetYear(undefined);
    if (isFailure(target)) return target;
    const { t, language } = translator(context);
    const { currency } = getJurisdiction(target.jurisdiction);
    return {
      reminders: (await taxReminderService.list(target.profile)).map(reminder => {
        const { title, body, amount } = reminderText(reminder, t, language, currency);
        return { id: reminder.id, title, what: body, ...(reminder.by ? { by: reminder.by } : {}), late: reminder.late, ...(amount ? { amount } : {}), ...(reminder.officialUrl ? { officialUrl: reminder.officialUrl } : {}) };
      }),
    };
  },
};

export const completeTaxReminderTool: AIToolDefinition<{ reminderId: string }, { success: true } | ToolFailure> = {
  name: 'complete_tax_reminder',
  description:
    'Mark a tax reminder as done, so that it is no longer shown. Only when the user says that they did the step, or that it does not concern them: it reports nothing to the tax office. Get reminderId from list_tax_reminders.',
  parameters: { type: 'object', properties: { reminderId: { type: 'string', description: 'Id of the reminder, from list_tax_reminders.' } }, required: ['reminderId'] },
  requiresConfirmation: true,
  preview: declarationPreview,
  execute: async ({ reminderId }) => {
    const target = await targetYear(undefined);
    if (isFailure(target)) return target;
    return (await taxReminderService.complete(target.profile, reminderId)) ? { success: true } : { success: false, error: 'reminder_not_found' };
  },
};
