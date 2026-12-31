/**
 * « What if… » for the assistant and MCP clients (TGLA-400): what a union, a child or a retirement payment would change,
 * with the calculation and the sentences of the page. Nothing is saved, so nothing waits for an approval.
 */
import { reportText } from '../../tax/export/reportText';
import { WHAT_IF_KINDS, type WhatIfKind, type WhatIfRequest } from '../../tax/whatIf/whatIf';
import { whatIfService } from '../../tax/whatIf/whatIfService';
import type { AIToolDefinition } from '../types';
import { isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { TAX_TEXTS, TAX_YEAR_HELP, translator, type ToolFailure } from './fiscalTools';

interface LifeEventParams {
  event: WhatIfKind;
  partnerIncome?: number;
  children?: number;
  payment?: number;
  taxYear?: string;
}

const requestOf = ({ event, partnerIncome, children, payment }: LifeEventParams): WhatIfRequest => {
  if (event === 'child') return { kind: event, children: children ?? 1 };
  if (event === 'retirement') return { kind: event, payment: payment ?? 0 };
  return { kind: 'union', ...(partnerIncome !== undefined ? { partnerIncome } : {}) };
};

export const simulateLifeEventTool: AIToolDefinition<LifeEventParams, Record<string, unknown> | (ToolFailure & { message?: string })> = {
  name: 'simulate_life_event',
  texts: TAX_TEXTS,
  description:
    `Work out what an event would change in the user's income tax before it happens: a marriage or civil partnership (union), more children (child), or a payment into a retirement plan, PER in France or pension in the UK (retirement). The year is computed again as if it had already happened, with the income the app knows; nothing is saved. Benefits other than UK Child Benefit are not counted: say so. ${NO_PROFILE_HELP} Any other failure gives a message to pass on, for example an income or a household still missing.`,
  parameters: {
    type: 'object',
    properties: {
      event: { type: 'string', enum: [...WHAT_IF_KINDS], description: 'What would happen' },
      partnerIncome: { type: 'number', description: "union: the other person's income over a year, before tax; 0 for none. Left out when the app already knows it. Never guess it" },
      children: { type: 'number', description: 'child: how many more children, 1 by default' },
      payment: { type: 'number', description: "retirement: what leaves the user's account" },
      taxYear: { type: 'string', description: `${TAX_YEAR_HELP}. Defaults to the last complete year.` },
    },
    required: ['event'],
  },
  requiresConfirmation: false,
  execute: async (params, context) => {
    const target = await targetYear(params.taxYear);
    if (isFailure(target)) return target;
    const result = await whatIfService.simulate(target.taxYear, target.profile, requestOf(params));
    const { t, language } = translator(context);
    if (result.status === 'blocked') return { success: false, error: result.reason, message: t(`tax:whatIf.blocked.${result.reason}`) };
    const text = reportText(t, language, result.currency, { wholeAmounts: true });
    return {
      taxYear: result.taxYear,
      currency: result.currency,
      taxBefore: result.before,
      taxAfter: result.after,
      ...(result.received ? { received: result.received } : {}),
      gainOverTheYear: result.gain,
      explanations: result.facts.map(({ key, params: values }) => t(`tax:whatIf.facts.${key}`, text.params(values))),
      officialUrl: result.officialUrl,
      saved: false,
    };
  },
};
