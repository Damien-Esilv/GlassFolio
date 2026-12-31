/**
 * Tax rates checked on the user's own machine (Epic E59 — TGLA-394), for the in-app assistant and MCP clients: what the
 * official sources changed, what it does to the user's tax, and corrections. The rules are the page « Rates used »'s.
 */
import type { AIExecutionContext, AIToolDefinition } from '../types';
import { rateText } from '../../tax/export/rateText';
import { getJurisdiction, type JurisdictionId } from '../../tax/jurisdictions';
import { rateEffect } from '../../tax/rateEffect';
import { resolveRegistryEntry } from '../../tax/registry/loadRegistry';
import type { RateChange, RateValue } from '../../tax/registry/rateCorrections';
import { listParams, type RegistryParam } from '../../tax/registry/schema';
import { taxRateService, type RateCheckResult } from '../../tax/registry/taxRateService';
import { declarationPreview } from './declarationPreview';
import { APPROVAL_HELP, isFailure, NO_PROFILE_HELP, targetYear } from './declarationTools';
import { TAX_TEXTS, TAX_YEAR_HELP, translator, type ToolFailure } from './fiscalTools';

/** Changes whose effect on the tax is worked out: each one prepares the year twice */
const MAX_EFFECTS = 12;

const STATES = { proposed: 'waiting_for_the_user', applied: 'in_force', dismissed: 'refused' } as const;

const paramOf = (jurisdiction: JurisdictionId, taxYear: string, path: string): RegistryParam | undefined => {
  const entry = resolveRegistryEntry(jurisdiction, taxYear)?.entry;
  return entry && listParams(entry.params).find(item => item.path === path)?.param;
};

/** A value in words, on one line. */
function inWords(jurisdiction: JurisdictionId, param: RegistryParam, value: RateValue | undefined, context?: AIExecutionContext): string {
  const { t, language } = translator(context);
  return rateText(t, language, getJurisdiction(jurisdiction).currency, param, value).join(' ; ');
}

export const getTaxRateStatusTool: AIToolDefinition<Record<string, never>, Record<string, unknown> | ToolFailure> = {
  name: 'get_tax_rate_status',
  texts: TAX_TEXTS,
  description:
    `Say whether the tax rates of the app are up to date: when the official sources (OpenFisca France, GOV.UK) were last asked, by this device itself, and every value that changed since this version of the app, with the value before and now, its source, its state (in_force, waiting_for_the_user, refused) and what it does to the user's tax of that year (for the first ${MAX_EFFECTS}). now is absent when GOV.UK changed a page and the user must read the new figure on it. A rate that is not listed is the app's own: get_tax_registry_info gives them all. An entirely new rule cannot be picked up this way. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: {} },
  execute: async (_params, context) => {
    const target = await targetYear(undefined);
    if (isFailure(target)) return target;
    const { jurisdiction, profile } = target;
    const { t } = translator(context);
    const status = taxRateService.status(jurisdiction);
    const changes = taxRateService.changes(jurisdiction);
    const described = async (change: RateChange, index: number): Promise<Record<string, unknown>> => {
      const { taxYear, path, state, origin, value, previous, sourceUrl, effectiveFrom } = change;
      const param = paramOf(jurisdiction, taxYear, path);
      const effect = state !== 'dismissed' && index < MAX_EFFECTS ? await rateEffect(change, profile) : null;
      return {
        taxYear,
        path,
        name: t(`tax:rates.labels.${jurisdiction}.${path}`),
        state: STATES[state],
        ...(origin === 'manual' ? { correctedByTheUser: true } : {}),
        ...(param ? { before: inWords(jurisdiction, param, previous, context), ...(value !== undefined ? { now: inWords(jurisdiction, param, value, context) } : {}) } : {}),
        source: sourceUrl,
        ...(effectiveFrom ? { since: effectiveFrom } : {}),
        ...(effect ? { taxBefore: effect.without, taxAfter: effect.with } : {}),
      };
    };
    return {
      success: true,
      jurisdiction,
      automaticCheck: status.automatic,
      ...(status.checkedAt ? { lastCheck: status.checkedAt } : {}),
      officialSourcesAnswered: status.reachable,
      followedAutomatically: taxRateService.followed(jurisdiction).size,
      waiting: status.waiting,
      changes: await Promise.all(changes.map(described)),
    };
  },
};

const ACTIONS = ['use_official', 'correct', 'undo', 'check_now', 'automatic_on', 'automatic_off'] as const;
type RateAction = typeof ACTIONS[number];

interface RateToolInput {
  action: RateAction;
  taxYear?: string;
  path?: string;
  value?: number;
  bands?: Array<{ startsAt: number; rate: number }>;
  periods?: Array<{ startsOn: string; value: number }>;
  sourceUrl?: string;
}

type RateToolResult =
  | { success: true; taxYear: string; path: string; name: string; now: string }
  | { success: true; checked: RateCheckResult }
  | { success: true; automaticCheck: boolean }
  | ToolFailure;

/** The new value in the shape its rate has, or null when what was given does not fit it. */
function valueFor(param: RegistryParam, { value, bands = [], periods = [] }: RateToolInput): RateValue | null {
  switch (param.kind) {
    case 'rate':
    case 'amount':
    case 'count': return typeof value === 'number' ? value : null;
    case 'brackets': return bands.length > 0 ? bands.map(({ startsAt, rate }, index) => ({ from: startsAt, to: bands[index + 1]?.startsAt ?? null, rate })) : null;
    case 'schedule': return periods.length > 0 ? periods.map(({ startsOn, value: rate }) => ({ from: startsOn, rate })) : null;
    case 'amountSchedule': return periods.length > 0 ? periods.map(({ startsOn, value: amount }) => ({ from: startsOn, amount })) : null;
    case 'ratio':
    case 'period': return null;
  }
}

export const setTaxRateTool: AIToolDefinition<RateToolInput, RateToolResult> = {
  name: 'set_tax_rate',
  texts: TAX_TEXTS,
  description:
    `Change a tax rate, threshold or scale the app computes with, for one tax year. action: use_official accepts the value an official source gives (from get_tax_rate_status); correct writes a value by hand, with the official page it is on; undo goes back to the value of the app; check_now asks the official sources again; automatic_on and automatic_off turn the weekly check on or off. The path of a rate comes from get_tax_registry_info or get_tax_rate_status. Rates are fractions (0.128 is 12.8 %). Give value for a single figure, bands for a scale (every band, the first one from 0), periods for a value that changes within the year. A wrong rate makes every tax of the year wrong: read the figure on the official page, never from memory. ${APPROVAL_HELP} ${NO_PROFILE_HELP}`,
  requiresConfirmation: true,
  preview: declarationPreview,
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS], description: 'What to do' },
      taxYear: { type: 'string', description: `${TAX_YEAR_HELP}. Defaults to the last complete year` },
      path: { type: 'string', description: 'Rate to change, for example "crypto.exemptionThreshold"' },
      value: { type: 'number', description: 'With correct: the new figure; a fraction for a rate' },
      bands: {
        type: 'array',
        description: 'With correct, for a scale: every band, in order',
        items: {
          type: 'object',
          description: 'One band',
          properties: { startsAt: { type: 'number', description: 'Amount the band starts at' }, rate: { type: 'number', description: 'Rate of the band, a fraction' } },
          required: ['startsAt', 'rate'],
        },
      },
      periods: {
        type: 'array',
        description: 'With correct, for a value that changes within the year: every value, in order',
        items: {
          type: 'object',
          description: 'One value and its first day',
          properties: { startsOn: { type: 'string', description: 'First day, YYYY-MM-DD' }, value: { type: 'number', description: 'The figure from that day; a fraction for a rate' } },
          required: ['startsOn', 'value'],
        },
      },
      sourceUrl: { type: 'string', description: 'With correct: address of the official page, https' },
    },
    required: ['action'],
  },
  execute: async (input, context) => {
    const { action, taxYear, path = '', sourceUrl = '' } = input;
    if (!ACTIONS.includes(action)) return { success: false, error: 'unknown_action', supported: [...ACTIONS] };
    const target = await targetYear(taxYear);
    if (isFailure(target)) return target;
    const { jurisdiction, taxYear: year } = target;
    if (action === 'check_now') return { success: true, checked: await taxRateService.check(jurisdiction, { force: true }) };
    if (action === 'automatic_on' || action === 'automatic_off') {
      await taxRateService.setAutomatic(action === 'automatic_on');
      return { success: true, automaticCheck: action === 'automatic_on' };
    }
    const param = paramOf(jurisdiction, year, path);
    if (!param) return { success: false, error: 'unknown_rate' };
    if (action === 'correct') {
      const value = valueFor(param, input);
      if (value === null) return { success: false, error: 'invalid_value' };
      const saved = await taxRateService.setRate({ jurisdiction, taxYear: year, path, value, sourceUrl });
      if (!saved.success) return saved;
    } else {
      const about = taxRateService.changes(jurisdiction).filter(change => change.taxYear === year && change.path === path);
      const change = action === 'use_official'
        ? about.find(({ origin }) => origin === 'official')
        : about.find(({ origin }) => origin === 'manual') ?? about.find(({ state }) => state !== 'dismissed');
      if (!change) return { success: false, error: 'not_found' };
      const done = await (action === 'use_official' ? taxRateService.accept(change.id) : taxRateService.dismiss(change.id));
      if (!done.success) return done;
    }
    const now = paramOf(jurisdiction, year, path) ?? param;
    return { success: true, taxYear: year, path, name: translator(context).t(`tax:rates.labels.${jurisdiction}.${path}`), now: inWords(jurisdiction, now, undefined, context) };
  },
};
