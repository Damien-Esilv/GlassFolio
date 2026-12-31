/**
 * Money received once (Epic E59 — TGLA-394): gifts, estates, winnings, sales and loans, for the in-app assistant and
 * MCP clients. The advice is the page's, in its words; get_declaration_progress reads what is recorded.
 */
import type { AIToolDefinition } from '../types';
import { SELF_ID } from '../../tax/household/household';
import { householdService } from '../../tax/household/householdService';
import { getJurisdiction } from '../../tax/jurisdictions';
import { reportText } from '../../tax/export/reportText';
import { GIVER_TIES, SOLD_GOODS, WINDFALL_KINDS, type GiverTie, type SoldGoods, type WindfallKind } from '../../tax/windfall/windfall';
import { windfallService } from '../../tax/windfall/windfallService';
import { declarationPreview } from './declarationPreview';
import { APPROVAL_HELP, isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { TAX_TEXTS, translator, type ToolFailure } from './fiscalTools';
import { windfallInWords } from './windfallWords';

interface WindfallToolInput {
  id?: string;
  remove?: boolean;
  operationId?: string;
  nothingToDeclare?: boolean;
  kind?: WindfallKind;
  date?: string;
  amount?: number;
  memberId?: string;
  from?: string;
  tie?: GiverTie;
  occasion?: boolean;
  giverAged?: boolean;
  giverHasChildren?: boolean;
  lateContributions?: boolean;
  professional?: boolean;
  goods?: SoldGoods;
  interest?: number;
  deathDate?: string;
  declared?: boolean;
}

type WindfallToolResult =
  | { success: true; id: string; taxYear: string; advice: Record<string, unknown> }
  | { success: true; removed: string }
  | { success: true; ignored: string }
  | (ToolFailure & { known?: string[] });

export const recordWindfallTool: AIToolDefinition<WindfallToolInput, WindfallToolResult> = {
  name: 'record_windfall',
  texts: TAX_TEXTS,
  description:
    `Record money, or an object, received once: a gift, an estate, life insurance after a death, winnings, the sale of a belonging, a loan paid back or received. Answers whether it is taxed, what to declare, where and by when, with the official page, and counts the allowances of earlier gifts of the same person. Never call it income. With an id from get_declaration_progress (moneyReceivedOnce) only what is given changes, and remove deletes it. For a transfer of moneyToExplain, pass its operationId with its date and amount once the user has said where it comes from; nothingToDeclare true sets it aside for good. The date decides the tax year. ${APPROVAL_HELP} ${NO_PROFILE_HELP}`,
  requiresConfirmation: true,
  // « id » is the sum's own here, a property's in the other tools
  preview: ({ id, ...params }, context) => declarationPreview({ ...(id !== undefined ? { windfallId: id } : {}), ...params }, context),
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Id of a sum already recorded; leave out to add one' },
      remove: { type: 'boolean', description: 'true: delete the sum with that id' },
      operationId: { type: 'string', description: 'Bank operation it comes from, from moneyToExplain' },
      nothingToDeclare: { type: 'boolean', description: 'true: that operation is nothing of the kind, and is not asked about again' },
      kind: { type: 'string', enum: [...WINDFALL_KINDS], description: 'What it is' },
      date: { type: 'string', description: 'Day it was received, YYYY-MM-DD' },
      amount: { type: 'number', description: "Amount or value in the country's currency; the user's part for an estate" },
      memberId: { type: 'string', description: 'Who received it: self by default, partner, or the id of a person of the household' },
      from: { type: 'string', description: 'First name of who gave it: allowances count for each person' },
      tie: { type: 'string', enum: [...GIVER_TIES], description: 'What the person who gives, or who died, is to the one who receives' },
      occasion: { type: 'boolean', description: 'A present for a birthday, a wedding, an exam, of a reasonable value' },
      giverAged: { type: 'boolean', description: 'France: the giver had reached the age that closes the exemption for family gifts' },
      giverHasChildren: { type: 'boolean', description: 'France: the uncle or aunt who gives has children' },
      lateContributions: { type: 'boolean', description: 'France, life insurance: contributions paid after the age where the rules change' },
      professional: { type: 'boolean', description: "Gambling is the user's regular activity, not luck" },
      goods: { type: 'string', enum: [...SOLD_GOODS], description: 'What was sold: everyday (furniture, car), metal (gold), precious (jewel, art, collectible), other' },
      interest: { type: 'number', description: 'Interest received on top of the money lent' },
      deathDate: { type: 'string', description: 'Date of the death, YYYY-MM-DD, for an estate or life insurance' },
      declared: { type: 'boolean', description: 'The user did what the advice asked for' },
    },
  },
  execute: async ({ id, remove, nothingToDeclare, operationId, memberId, ...facts }, context) => {
    const target = await targetYear(undefined);
    if (isFailure(target)) return target;
    const { jurisdiction } = target;
    if (nothingToDeclare) {
      const { date, amount } = facts;
      if (!operationId || !date || !Number.isFinite(Number(amount))) return { success: false, error: 'operation_needed' };
      await windfallService.ignore(jurisdiction, { id: operationId, date, amount: Number(amount) });
      return { success: true, ignored: operationId };
    }
    const current = id ? windfallService.find(jurisdiction, id) : undefined;
    if (id && !current) return { success: false, error: 'not_found' };
    if (current && remove) return (await windfallService.remove(current.id)) ? { success: true, removed: current.id } : { success: false, error: 'not_found' };
    const people = [SELF_ID, ...householdService.members().map(member => member.id)];
    if (memberId !== undefined && !people.includes(memberId)) return { success: false, error: 'unknown_person', known: people };
    const changes = Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)) as typeof facts;
    const kind = changes.kind ?? current?.kind;
    const { kinds } = getJurisdiction(jurisdiction).windfalls;
    if (!kind || !kinds.includes(kind)) return { success: false, error: 'invalid_kind', supported: [...kinds] };
    const saved = await windfallService.save({
      ...current,
      ...changes,
      jurisdiction,
      kind,
      date: changes.date ?? current?.date ?? '',
      amount: Number(changes.amount ?? current?.amount),
      ...(memberId ? { memberId } : {}),
      ...(operationId ? { operationId } : {}),
    });
    if (!saved.success) return { success: false, error: saved.error, ...(saved.error === 'missing_tie' ? { supported: [...GIVER_TIES] } : {}) };
    const { windfall } = saved;
    const view = windfallService.ofYear(jurisdiction, windfall.taxYear).find(item => item.windfall.id === windfall.id);
    const { t, language } = translator(context);
    const text = reportText(t, language, getJurisdiction(jurisdiction).currency, { wholeAmounts: true });
    return { success: true, id: windfall.id, taxYear: windfall.taxYear, advice: view ? windfallInWords(view, t, text) : {} };
  },
};
