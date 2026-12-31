/**
 * Dated advice for the running tax year (TGLA-402): what is left to use before it ends and what is worth waiting for,
 * with the user's own figures. The same list as « Through the year » on the page; nothing is changed.
 */
import i18n from 'i18next';
import { reportText } from '../../tax/export/reportText';
import { taxOptimizationService } from '../../tax/taxOptimizationService';
import type { AIToolDefinition } from '../types';
import { isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { TAX_TEXTS, translator, type ToolFailure } from './fiscalTools';
import { leverWords } from './leverWords';

export const getYearTaxTipsTool: AIToolDefinition<Record<string, never>, Record<string, unknown> | ToolFailure> = {
  name: 'get_year_tax_tips',
  texts: TAX_TEXTS,
  description:
    `List what the user can still do for their tax in the tax year that is running, each with its date: tax-free student pay left, allowances lost at the end of the year, losses about to expire, a plan about to mature, a sale worth putting off to the next tax year. timing "before" is the last day to act, "from" the first day worth waiting for. Rules of the law applied to the user's figures, not investment advice: never tell the user to buy or sell because of tax alone. An empty list means nothing depends on a date now. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: {} },
  requiresConfirmation: false,
  execute: async (_params, context) => {
    const target = await targetYear(undefined);
    if (isFailure(target)) return target;
    const { taxYear, currency, levers } = await taxOptimizationService.currentTips(target.profile);
    const { t, language } = translator(context);
    const text = reportText(t, language, currency, { wholeAmounts: true });
    return { taxYear, currency, tips: levers.map(lever => leverWords(lever, t, text, key => i18n.exists(key, { lng: language }))), disclaimer: t('tax:prepare.disclaimer') };
  },
};
