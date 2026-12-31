/** The papers that prove a return, for the assistant and MCP clients (TGLA-403). GlassFolio holds none of them. */
import { formatLocalizedDay } from '../../../utils/date';
import { declarationService } from '../../tax/declaration/declarationService';
import { getJurisdiction } from '../../tax/jurisdictions';
import type { AIToolDefinition } from '../types';
import { isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { TAX_TEXTS, TAX_YEAR_HELP, translator, type ToolFailure } from './fiscalTools';

export const listTaxRecordsTool: AIToolDefinition<{ taxYear?: string }, Record<string, unknown> | ToolFailure> = {
  name: 'list_tax_records',
  texts: TAX_TEXTS,
  description:
    `List the papers the user must keep for a tax year, from what their return declares: what each one proves, who gives it, how long it can be asked for (keepUntil; absent while an investment is still held or a loss is not used), and whether the user ticked it as put away. GlassFolio does not store the papers themselves: never say that it has them. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: { taxYear: { type: 'string', description: `${TAX_YEAR_HELP}. Defaults to the last complete year.` } } },
  requiresConfirmation: false,
  execute: async ({ taxYear }, context) => {
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    const { records } = await declarationService.load(target.taxYear, target.profile);
    const { t, language } = translator(context);
    return {
      taxYear: target.taxYear,
      putAway: records.filter(({ kept }) => kept).length,
      records: records.map(({ id, term, until, names, kept }) => ({
        paper: t(`tax:records.items.${id}.title`),
        why: t(`tax:records.items.${id}.why`),
        ...(names.length > 0 ? { from: names } : {}),
        howLong: t(`tax:records.terms.${term}`, until ? { date: formatLocalizedDay(until, language, 'long') } : {}),
        ...(until ? { keepUntil: until } : {}),
        putAway: kept,
      })),
      officialUrl: getJurisdiction(target.jurisdiction).declaration.records.officialUrl,
    };
  },
};
