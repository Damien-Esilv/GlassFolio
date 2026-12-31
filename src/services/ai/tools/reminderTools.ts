/** Tax reminders for the assistant and MCP clients (TGLA-404): the list of the tax page, and « done ». */
import { getJurisdiction } from '../../tax/jurisdictions';
import { taxReminderService } from '../../tax/reminders/reminderService';
import type { TaxReminder } from '../../tax/reminders/reminders';
import { reminderText } from '../../tax/reminders/reminderText';
import type { ReportTranslate } from '../../tax/export/reportText';
import type { AIExecutionContext, AIParameterSummary, AIToolDefinition } from '../types';
import { declarationPreview } from './declarationPreview';
import { isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { TAX_TEXTS, translator, type ToolFailure } from './fiscalTools';

/** A date to remember in the words of its card, for every tool that lists some. */
export function reminderInWords(reminder: TaxReminder, t: ReportTranslate, language: string, currency: string): Record<string, unknown> {
  const { title, body, amount, worth } = reminderText(reminder, t, language, currency);
  const { by, since, officialUrl } = reminder;
  return { title, what: body, ...(by ? { by } : since ? { since } : {}), ...(amount ? { amount } : {}), ...(worth.length > 0 ? { worth } : {}), ...(officialUrl ? { officialUrl } : {}) };
}

export const listTaxRemindersTool: AIToolDefinition<Record<string, never>, Record<string, unknown> | ToolFailure> = {
  name: 'list_tax_reminders',
  texts: TAX_TEXTS,
  description:
    `List what the user has to do for their taxes by a date, from what they recorded: a marriage, separation, death or birth to report, a gift or estate to declare, a tax notice to compare, registering for or paying Self Assessment, advice that ends with the tax year, and the dates of an estate that is on file, the user's or a relative's: a tax-free gift that can be made again, a birthday that opens or ends something, a rule that changes. Each has its last day (by, absent when the law sets none) or the day it opens (since), whether it is late, what acting is worth and what a death would cost before and after that day (worth), and the official page. The user does these steps on the official site: never say that GlassFolio did them. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: {} },
  requiresConfirmation: false,
  execute: async (_params, context) => {
    const target = await targetYear(undefined);
    if (isFailure(target)) return target;
    const { t, language } = translator(context);
    const { currency } = getJurisdiction(target.jurisdiction);
    return {
      reminders: (await taxReminderService.list(target.profile)).map(reminder => ({ id: reminder.id, late: reminder.late, ...reminderInWords(reminder, t, language, currency) })),
    };
  },
};

/** Named as on the page: the title of a date holds a name, an age or a year that its id does not have. */
const reminderPreview = async (params: { reminderId: string }, context?: AIExecutionContext): Promise<AIParameterSummary[]> => {
  const asked = declarationPreview(params, context);
  const target = await targetYear(undefined);
  if (isFailure(target)) return asked;
  const reminder = (await taxReminderService.list(target.profile)).find(({ id }) => id === params.reminderId);
  if (!reminder) return asked;
  const { t, language } = translator(context);
  const { title, body } = reminderText(reminder, t, language, getJurisdiction(target.jurisdiction).currency);
  return asked.map(({ label }) => ({ label, values: [title, body] }));
};

export const completeTaxReminderTool: AIToolDefinition<{ reminderId: string }, { success: true } | ToolFailure> = {
  name: 'complete_tax_reminder',
  texts: TAX_TEXTS,
  description:
    'Mark a tax reminder as done, so that it is no longer shown. Only when the user says that they did the step, or that it does not concern them: it reports nothing to the tax office. Get reminderId from list_tax_reminders.',
  parameters: { type: 'object', properties: { reminderId: { type: 'string', description: 'Id of the reminder, from list_tax_reminders.' } }, required: ['reminderId'] },
  requiresConfirmation: true,
  preview: (params, context) => reminderPreview({ reminderId: String(params.reminderId) }, context),
  execute: async ({ reminderId }) => {
    const target = await targetYear(undefined);
    if (isFailure(target)) return target;
    return (await taxReminderService.complete(target.profile, reminderId)) ? { success: true } : { success: false, error: 'reminder_not_found' };
  },
};
