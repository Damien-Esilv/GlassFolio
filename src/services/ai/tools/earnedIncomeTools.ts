/**
 * Earned income by tax year (Epic E55 — TGLA-374), for the in-app assistant and MCP clients: read the lines of a year
 * (with the cash flow's estimate), and set them, for example from a payslip dropped in the chat. Setting them changes
 * the tax report, so it waits for the user's approval.
 */
import type { AIToolDefinition } from '../types';
import { declarationPreview } from './declarationPreview';
import { TAX_TEXTS } from './fiscalTools';
import { userRepository } from '../../repositories';
import { taxReportService } from '../../tax/taxReportService';
import { getJurisdiction, type JurisdictionId } from '../../tax/jurisdictions';
import { EARNED_INCOME_KINDS, EARNED_INCOME_NATURES, EARNED_INCOME_SOURCES, earnedIncomeTotal, type EarnedIncomeKind, type EarnedIncomeNature, type EarnedIncomeSource } from '../../tax/engine/earnedIncome';
import { holderShare, SELF_ID } from '../../tax/household/household';
import { householdService } from '../../tax/household/householdService';
import { earnedIncomeService, type CashflowIncomeEstimate, type EarnedIncomeError } from '../../tax/income/earnedIncomeService';

type ToolError = EarnedIncomeError | 'profile_missing' | 'invalid_mode' | 'unknown_person';

/** The user, or someone of their household; an account in both names has no salary */
const isPerson = (id: string): boolean => id === SELF_ID || householdService.members().some(member => member.id === id);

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
  /** The same for the other people of the household, by id */
  actualExpensesByPerson?: Record<string, number>;
  /** `notOnReturn`: someone whose income goes on another return; it is not in the total */
  lines?: Array<{ id: string; notOnReturn?: boolean; nature?: EarnedIncomeNature; memberId?: string; kind: EarnedIncomeKind; label: string; amount: number; source: EarnedIncomeSource; taxWithheld?: number; periodStart?: string; periodEnd?: string }>;
  yearsWithLines?: string[];
  /** Salaries seen in the cash flow of the year, by payer: net pay received, not the taxable figure */
  cashflowEstimate?: CashflowIncomeEstimate[];
}

export const listEarnedIncomeTool: AIToolDefinition<{ taxYear?: string }, EarnedIncomeListResult> = {
  name: 'list_earned_income',
  texts: TAX_TEXTS,
  description:
    'List the earned income of a tax year in the user\'s tax country: salaries, unemployment or taxable benefits, pensions and other income, one line per payer, each with its source (payslip, manual, cashflow estimate). France: amounts are net taxable (net imposable) before the flat 10 % deduction, which the report applies; United Kingdom: gross pay. nature tells a student job, an apprenticeship or an internship apart (France: part of it is exempt); memberId is the person of the household whose income it is, the user when absent; notOnReturn marks someone whose income goes on another return (a former partner, a couple filing apart), left out of the total. Also returns the actual professional costs claimed (France), the years that have lines, and the salaries seen in the cash flow of the year as an estimate. A year without lines is unknown: the tax report then shows no tax band and no PFU/scale recommendation.',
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
    const members = taxReportService.returnMembers(target.jurisdiction, target.taxYear);
    const summary = earnedIncomeService.yearSummary(target.jurisdiction, target.taxYear, members);
    const costs = householdService.members().flatMap(({ id }) => {
      const amount = earnedIncomeService.actualExpenses(target.jurisdiction, target.taxYear, id);
      return amount ? [[id, amount] as const] : [];
    });
    return {
      success: true,
      jurisdiction: target.jurisdiction,
      taxYear: target.taxYear,
      currency: getJurisdiction(target.jurisdiction).currency,
      known: summary.known,
      estimated: summary.estimated,
      total: Math.round(earnedIncomeTotal(summary) * 100) / 100,
      actualExpenses: summary.actualExpenses,
      ...(costs.length > 0 ? { actualExpensesByPerson: Object.fromEntries(costs) } : {}),
      lines: lines.map(line => ({
        id: line.id, kind: line.kind, label: line.label, amount: line.amount, source: line.source,
        ...(line.nature ? { nature: line.nature } : {}),
        ...(line.memberId ? { memberId: line.memberId } : {}),
        ...(members && holderShare(line.memberId, members) === 0 ? { notOnReturn: true } : {}),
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
  nature?: EarnedIncomeNature;
  memberId?: string;
  taxWithheld?: number;
  periodStart?: string;
  periodEnd?: string;
}

export const setEarnedIncomeTool: AIToolDefinition<
  { taxYear: string; mode: 'replace' | 'add'; lines: SetLine[]; actualExpenses?: number; memberId?: string },
  { success: boolean; error?: ToolError; taxYear?: string; saved?: number }
> = {
  name: 'set_earned_income',
  texts: TAX_TEXTS,
  description:
    'Set the earned income of a tax year in the user\'s tax country, one line per payer (employer, benefit, pension). mode "replace" replaces every line of the year, mode "add" adds the lines to the existing ones. Use source "payslip" for figures read on a payslip, P60 or P45 the user shared, "manual" for figures the user gave, "cashflow" for an estimate from list_earned_income\'s cashflowEstimate. France: give the net taxable amount (net imposable, the yearly total of the December or last payslip), never net pay; United Kingdom: gross pay. actualExpenses (France) replaces the flat 10 % deduction by actual professional costs, 0 goes back to the flat deduction; memberId says whose costs they are. France: set the nature of a student job, an apprenticeship or an internship, part of which is exempt, and give the whole taxable amount: the app removes the exempt part. Mode "replace" also replaces the lines of the other people of the household: send them all. Requires explicit human confirmation. Call list_earned_income first.',
  requiresConfirmation: true,
  preview: declarationPreview,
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
            nature: { type: 'string', enum: [...EARNED_INCOME_NATURES], description: 'France: student_job, apprenticeship or internship for a salary; disability or support for a pension; ordinary otherwise' },
            memberId: { type: 'string', description: 'Person of the household who earned it, from get_declaration_progress; the user when absent' },
            source: { type: 'string', enum: [...EARNED_INCOME_SOURCES], description: 'Where the figure comes from; manual by default' },
            taxWithheld: { type: 'number', description: 'Income tax withheld at source on it (prélèvement à la source, PAYE), optional' },
            periodStart: { type: 'string', description: 'First day of the period paid, YYYY-MM-DD, optional' },
            periodEnd: { type: 'string', description: 'Last day of the period paid, YYYY-MM-DD, optional' },
          },
          required: ['kind', 'label', 'amount'],
        },
      },
      actualExpenses: { type: 'number', description: 'France only: actual professional costs of the year instead of the flat deduction; 0 to remove' },
      memberId: { type: 'string', description: 'Person whose actual costs are given; the user when absent' },
    },
    required: ['taxYear', 'mode', 'lines'],
  },
  execute: async ({ taxYear, mode, lines, actualExpenses, memberId }) => {
    const target = await profileJurisdiction(taxYear);
    if (!target) return { success: false, error: 'profile_missing' };
    if (mode !== 'replace' && mode !== 'add') return { success: false, error: 'invalid_mode' };
    if ([memberId, ...(lines ?? []).map(line => line.memberId)].some(id => id !== undefined && !isPerson(id))) return { success: false, error: 'unknown_person' };
    const inputs = (lines ?? []).map(line => ({
      kind: line.kind,
      label: String(line.label ?? ''),
      amount: Number(line.amount),
      source: line.source ?? 'manual',
      ...(line.nature && line.nature !== 'ordinary' ? { nature: line.nature } : {}),
      ...(line.memberId && line.memberId !== SELF_ID ? { memberId: line.memberId } : {}),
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
      const result = await earnedIncomeService.setActualExpenses(target.jurisdiction, taxYear, Number(actualExpenses), memberId);
      if (!result.success) return { success: false, error: result.error };
    }
    return { success: true, taxYear, saved: inputs.length };
  },
};
