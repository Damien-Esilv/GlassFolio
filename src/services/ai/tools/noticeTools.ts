/**
 * The tax notice for the assistant and MCP clients (TGLA-401): the official calculation against the app's, why they
 * differ and what can be done, in the sentences of the page. Figures given here are compared, never saved.
 */
import { reportText } from '../../tax/export/reportText';
import { householdService } from '../../tax/household/householdService';
import { personName } from '../../tax/household/personName';
import { getJurisdiction } from '../../tax/jurisdictions';
import { NOTICE_FIGURES, type NoticeFigures } from '../../tax/notice/notice';
import { noticeReasonText, noticeRemedyText } from '../../tax/notice/noticeText';
import { noticeService } from '../../tax/notice/noticeService';
import type { AIToolDefinition } from '../types';
import { isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { TAX_TEXTS, TAX_YEAR_HELP, translator, type ToolFailure } from './fiscalTools';

type CompareNoticeParams = NoticeFigures & { taxYear?: string };

export const compareTaxNoticeTool: AIToolDefinition<CompareNoticeParams, Record<string, unknown> | ToolFailure> = {
  name: 'compare_tax_notice',
  texts: TAX_TEXTS,
  description:
    `Compare the official tax calculation the user received (avis d'impôt in France, SA302 or P800 in the UK) with the app's own: each line side by side, what explains a gap, and what can still be corrected, until when. Figures given here are only compared, never saved; without any, the notice saved in GlassFolio is used. Copy the figures from the document, never guess them. The app estimates: the official document stands until it is corrected. ${NO_PROFILE_HELP} "notice_missing" means no figure was given and no notice is saved; "income_missing" means the year's income is not in the app yet.`,
  parameters: {
    type: 'object',
    properties: {
      incomeTax: { type: 'number', description: 'Income tax of the year, after reductions and credits, before what was already withheld' },
      taxableIncome: { type: 'number', description: 'Taxable income' },
      referenceIncome: { type: 'number', description: 'France: revenu fiscal de référence' },
      shares: { type: 'number', description: 'France: number of shares (nombre de parts)' },
      socialContributions: { type: 'number', description: 'France: social contributions (prélèvements sociaux)' },
      capitalGainsTax: { type: 'number', description: 'UK: Capital Gains Tax' },
      withheld: { type: 'number', description: 'Tax already withheld or paid in the year' },
      taxYear: { type: 'string', description: `${TAX_YEAR_HELP}. Defaults to the last complete year.` },
    },
  },
  requiresConfirmation: false,
  execute: async (params, context) => {
    const target = await targetYear(params.taxYear);
    if (isFailure(target)) return target;
    const { jurisdiction, taxYear, profile } = target;
    const figures: NoticeFigures = Object.fromEntries(NOTICE_FIGURES.flatMap(figure => (params[figure] === undefined ? [] : [[figure, params[figure]]])));
    const check = await noticeService.check(taxYear, profile, Object.keys(figures).length > 0 ? { figures } : {});
    if (check.status === 'none') return { success: false, error: 'notice_missing' };
    if (check.status === 'incomplete') return { success: false, error: 'income_missing' };
    const { currency } = getJurisdiction(jurisdiction);
    const { t, language } = translator(context);
    const text = reportText(t, language, currency, { wholeAmounts: true });
    const nameOf = (id: string): string => personName(id, householdService.members(), t);
    return {
      taxYear, currency,
      verdict: check.verdict,
      summary: t(`tax:notice.verdicts.${check.verdict}`, { amount: text.money(Math.abs(check.gap)) }),
      gap: check.gap,
      lines: check.lines.map(({ figure, app, notice, same }) => ({ line: t(`tax:notice.figures.${figure}`), app, document: notice, same })),
      reasons: check.reasons.map(reason => noticeReasonText(reason, t, text, nameOf)),
      whatToDo: check.remedies.map(remedy => ({ text: noticeRemedyText(remedy, t, language), url: remedy.url })),
      saved: false,
    };
  },
};
