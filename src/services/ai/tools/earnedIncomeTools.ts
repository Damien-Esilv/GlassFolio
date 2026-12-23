/**
 * Earned income by tax year (Epic E55 — TGLA-374), for the in-app assistant and MCP clients: read the lines of a year
 * (with the cash flow's estimate), and set them, for example from a payslip dropped in the chat. Setting them changes
 * the tax report, so it waits for the user's approval.
 */
import type { AIToolDefinition } from '../types';
import { userRepository } from '../../repositories';
import { taxReportService } from '../../tax/taxReportService';
import { getJurisdiction, type JurisdictionId } from '../../tax/jurisdictions';
import { EARNED_INCOME_KINDS, EARNED_INCOME_SOURCES, earnedIncomeTotal, type EarnedIncomeKind, type EarnedIncomeSource } from '../../tax/engine/earnedIncome';
import { earnedIncomeService, type CashflowIncomeEstimate, type EarnedIncomeError } from '../../tax/income/earnedIncomeService';

type ToolError = EarnedIncomeError | 'profile_missing' | 'invalid_mode';

async function profileJurisdiction(taxYear: string | undefined): Promise<{ jurisdiction: JurisdictionId; taxYear: string } | null> {
  const user = await userRepository.getUser().catch(() => null);
  const profile = user?.preferences?.fiscalProfile;
  const resolved = taxReportService.resolveProfile(profile);
  if (!resolved) return null;
  return { jurisdiction: resolved.jurisdiction, taxYear: taxYear || taxReportService.defaultTaxYear(profile) || '' };
}

export interface EarnedIncomeListResult {
  success: boolean;
  error?: ToolError;
  jurisdiction?: JurisdictionId;
  taxYear?: string;
  currency?: string;
  /** False when the year has no line: the report then knows no tax band and recommends nothing */
  known?: boolean;
  estimated?: boolean;
  total?: number;
  actualExpenses?: number;
  lines?: Array<{ id: string; kind: EarnedIncomeKind; label: string; amount: number; source: EarnedIncomeSource; taxWithheld?: number; periodStart?: string; periodEnd?: string }>;
  yearsWithLines?: string[];
  /** Salaries seen in the cash flow of the year, by payer: net pay received, not the taxable figure */
  cashflowEstimate?: CashflowIncomeEstimate[];
}

export const listEarnedIncomeTool: AIToolDefinition<{ taxYear?: string }, EarnedIncomeListResult> = {
  name: 'list_earned_income',
  description:
    'List the earned income of a tax year in the user\'s tax country: salaries, unemployment or taxable benefits, pensions and other income, one line per payer, each with its source (payslip, manual, cashflow estimate). France: amounts are net taxable (net imposable) before the flat 10 % deduction, which the report applies; United Kingdom: gross pay. Also returns the actual professional costs claimed (France), the years that have lines, and the salaries seen in the cash flow of the year as an estimate. A year without lines is unknown: the tax report then shows no tax band and no PFU/scale recommendation.',
  parameters: {
    type: 'object',
    properties: {
      taxYear: { type: 'string', description: 'Tax year: "2025" in France, "2025-26" in the United Kingdom. Defaults to the last complete year.' },
    },
  },
  execute: async ({ taxYear }) => {
    const target = await profileJurisdiction(taxYear);
    if (!target || !target.taxYear) return { success: false, error: 'profile_missing' };
    const lines = await earnedIncomeService.list(target.jurisdiction, target.taxYear);
    const summary = earnedIncomeService.yearSummary(target.jurisdiction, target.taxYear);
    return {
      success: true,
      jurisdiction: target.jurisdiction,
      taxYear: target.taxYear,
      currency: getJurisdiction(target.jurisdiction).currency,
      known: summary.known,
      estimated: summary.estimated,
      total: Math.round(earnedIncomeTotal(summary) * 100) / 100,
      actualExpenses: summary.actualExpenses,
      lines: lines.map(line => ({
        id: line.id, kind: line.kind, label: line.label, amount: line.amount, source: line.source,
        ...(line.taxWithheld !== undefined ? { taxWithheld: line.taxWithheld } : {}),
        ...(line.periodStart ? { periodStart: line.periodStart } : {}),
        ...(line.periodEnd ? { periodEnd: line.periodEnd } : {}),
      })),
      yearsWithLines: earnedIncomeService.yearsWithLines(target.jurisdiction),
      cashflowEstimate: await earnedIncomeService.estimateFromCashflow(target.jurisdiction, target.taxYear),
    };
  },
};

interface SetLine {
  kind: EarnedIncomeKind;
  label: string;
  amount: number;
  source?: EarnedIncomeSource;
  taxWithheld?: number;
  periodStart?: string;
  periodEnd?: string;
}

export const setEarnedIncomeTool: AIToolDefinition<
  { taxYear: string; mode: 'replace' | 'add'; lines: SetLine[]; actualExpenses?: number },
  { success: boolean; error?: ToolError; taxYear?: string; saved?: number }
> = {
  name: 'set_earned_income',
  description:
    'Set the earned income of a tax year in the user\'s tax country, one line per payer (employer, benefit, pension). mode "replace" replaces every line of the year, mode "add" adds the lines to the existing ones. Use source "payslip" for figures read on a payslip, P60 or P45 the user shared, "manual" for figures the user gave, "cashflow" for an estimate from list_earned_income\'s cashflowEstimate. France: give the net taxable amount (net imposable, the yearly total of the December or last payslip), never net pay; United Kingdom: gross pay. actualExpenses (France) replaces the flat 10 % deduction by actual professional costs, 0 goes back to the flat deduction. Requires explicit human confirmation. Call list_earned_income first.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      taxYear: { type: 'string', description: 'Tax year: "2025" in France, "2025-26" in the United Kingdom' },
      mode: { type: 'string', enum: ['replace', 'add'], description: 'replace: the lines become the whole year; add: added to the existing lines' },
      lines: {
        type: 'array',
        description: 'Income lines of the year',
        items: {
          type: 'object',
          description: 'One payer',
          properties: {
            kind: { type: 'string', enum: [...EARNED_INCOME_KINDS], description: 'salary, unemployment (and other taxable benefits), pension or other' },
            label: { type: 'string', description: 'Employer, pension fund or benefit name' },
            amount: { type: 'number', description: 'Yearly amount in the country\'s currency (France: net taxable; United Kingdom: gross pay)' },
            source: { type: 'string', enum: [...EARNED_INCOME_SOURCES], description: 'Where the figure comes from; manual by default' },
            taxWithheld: { type: 'number', description: 'Income tax withheld at source on it (prélèvement à la source, PAYE), optional' },
            periodStart: { type: 'string', description: 'First day of the period paid, YYYY-MM-DD, optional' },
            periodEnd: { type: 'string', description: 'Last day of the period paid, YYYY-MM-DD, optional' },
          },
          required: ['kind', 'label', 'amount'],
        },
      },
      actualExpenses: { type: 'number', description: 'France only: actual professional costs of the year instead of the flat deduction; 0 to remove' },
    },
    required: ['taxYear', 'mode', 'lines'],
  },
  execute: async ({ taxYear, mode, lines, actualExpenses }) => {
    const target = await profileJurisdiction(taxYear);
    if (!target) return { success: false, error: 'profile_missing' };
    if (mode !== 'replace' && mode !== 'add') return { success: false, error: 'invalid_mode' };
    const inputs = (lines ?? []).map(line => ({
      kind: line.kind,
      label: String(line.label ?? ''),
      amount: Number(line.amount),
      source: line.source ?? 'manual',
      ...(line.taxWithheld !== undefined ? { taxWithheld: Number(line.taxWithheld) } : {}),
      ...(line.periodStart ? { periodStart: line.periodStart } : {}),
      ...(line.periodEnd ? { periodEnd: line.periodEnd } : {}),
    }));
    if (mode === 'replace') {
      const result = await earnedIncomeService.replaceYear(target.jurisdiction, taxYear, inputs);
      if (!result.success) return { success: false, error: result.error };
    } else {
      for (const input of inputs) {
        const result = await earnedIncomeService.addLine({ ...input, jurisdiction: target.jurisdiction, taxYear });
        if (!result.success) return { success: false, error: result.error };
      }
    }
    if (actualExpenses !== undefined && getJurisdiction(target.jurisdiction).earnedIncome.actualExpenses) {
      const result = await earnedIncomeService.setActualExpenses(target.jurisdiction, taxYear, Number(actualExpenses));
      if (!result.success) return { success: false, error: result.error };
    }
    return { success: true, taxYear, saved: inputs.length };
  },
};
