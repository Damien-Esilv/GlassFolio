/**
 * What the user reads before approving a change to their return (Epic E58 — TGLA-385): people, accounts and boxes by
 * their name, options in the words of the page. Every parameter received is shown, a word this file does not know as it
 * came: nothing is approved without being seen.
 */
import i18n from 'i18next';
import type { AIExecutionContext, AIParameterSummary } from '../types';
import { db } from '../../db';
import { jointPartnerOf, PARTNER_ID, SELF_ID } from '../../tax/household/household';
import { personName } from '../../tax/household/personName';
import { householdService } from '../../tax/household/householdService';
import { listAvailableJurisdictions } from '../../tax/jurisdictions';
import { rateText } from '../../tax/export/rateText';
import { listRegistryBoxes, resolveRegistryEntry } from '../../tax/registry/loadRegistry';
import { listParams } from '../../tax/registry/schema';
import { RENTAL_FIELDS } from '../../tax/rental/rentalYear';
import { businessYearService } from '../../tax/business/businessYearService';
import { rentalYearService } from '../../tax/rental/rentalYearService';
import { windfallService } from '../../tax/windfall/windfallService';

const MAX_TEXT_LENGTH = 160;
const FIELDS = 'ai:actionCard.fields.';

/** Where the words of a parameter's values are, when they are not free text */
const VALUE_KEYS: Readonly<Record<string, readonly string[]>> = {
  status: ['tax:household.statuses.FR.', 'tax:household.residence.statuses.'],
  plan: ['tax:household.studentLoan.plans.'],
  flags: ['tax:business.flags.'],
  partnerStatus: ['tax:household.statuses.FR.'],
  lastUnion: ['tax:household.lastUnions.'],
  relation: ['tax:household.relations.'],
  care: ['tax:household.cares.'],
  schooling: ['tax:household.schoolingLevels.'],
  filing: ['tax:prepare.choices.filing.options.'],
  kind: ['tax:rental.kinds.', 'tax:business.kinds.', 'tax:earnedIncome.kinds.', 'tax:windfall.kinds.'],
  tie: ['tax:windfall.ties.'],
  goods: ['tax:windfall.goods.'],
  action: ['ai:actionCard.rateActions.'],
  nature: ['tax:earnedIncome.natures.', 'tax:earnedIncome.pensionNatures.'],
  source: ['tax:earnedIncome.sources.'],
  step: ['tax:prepare.steps.'],
  use: ['portfolio:realEstate.uses.'],
  letting: ['portfolio:realEstate.lettings.'],
  holding: ['portfolio:realEstate.scpi.holdings.'],
  answer: ['cashflow:rents.question.', 'ai:actionCard.rentAnswers.'],
};
/** Answers whose words can name the partner */
const PARTNER_WORDS: Readonly<Record<string, string>> = { returnId: 'tax:prepare.returns.', childOf: 'tax:household.parentsOf.', claimedBy: 'tax:household.claims.' };
const PERSON_KEYS: ReadonlySet<string> = new Set(['memberId', 'holderId', 'personId', 'notDependants']);

/** What a tool's figures and its id are about, when they are not a let property's */
interface PreviewSubject { fields: string; id: string }
const RENTAL: PreviewSubject = { fields: 'tax:rental.fields.', id: 'property' };
const BUSINESS: PreviewSubject = { fields: 'tax:business.fields.', id: 'business' };

export const declarationPreview = (params: Record<string, unknown>, context?: AIExecutionContext): AIParameterSummary[] => preview(params, context, RENTAL);
export const businessPreview = (params: Record<string, unknown>, context?: AIExecutionContext): AIParameterSummary[] => preview(params, context, BUSINESS);

function preview(params: Record<string, unknown>, context: AIExecutionContext | undefined, subject: PreviewSubject): AIParameterSummary[] {
  const lng = context?.language ?? i18n.language;
  const word = (key: string): string | undefined => (i18n.exists(key, { lng }) ? String(i18n.t(key, { lng })) : undefined);

  const person = (id: string): string | undefined => {
    const members = householdService.members();
    const known = id === SELF_ID || jointPartnerOf(id) !== null || members.some(member => member.id === id);
    return known ? personName(id, members, (key, options) => String(i18n.t(key, { ...options, lng }))) : undefined;
  };
  const box = (concept: string): string | undefined => {
    const asked = typeof params.taxYear === 'string' ? params.taxYear : undefined;
    for (const module of listAvailableJurisdictions()) {
      const years = module.taxYear.supported(new Date().toISOString().slice(0, 10));
      const year = asked && years.includes(asked) ? asked : years[years.length - 1];
      const found = listRegistryBoxes(module.id, year).find(item => item.concept === concept);
      if (!found) continue;
      const text = word(`tax:report.boxes.${found.formId}.${found.boxId}`) ?? word(`tax:report.boxes.${found.formId}.${concept}`);
      return [found.boxId, text].filter(Boolean).join(' · ');
    }
    return undefined;
  };
  /** The rate a path names, in the country whose tax years are written like the one asked for */
  const rate = (path: string): { name: string; words: (value: unknown) => string | undefined } | undefined => {
    const asked = typeof params.taxYear === 'string' ? params.taxYear : undefined;
    for (const module of listAvailableJurisdictions()) {
      const name = word(`tax:rates.labels.${module.id}.${path}`);
      const supported = module.taxYear.supported(new Date().toISOString().slice(0, 10));
      if (!name || (asked && !module.taxYear.window(asked))) continue;
      const entry = resolveRegistryEntry(module.id, asked ?? supported[supported.length - 1])?.entry;
      const param = entry && listParams(entry.params).find(item => item.path === path)?.param;
      const single = param?.kind === 'rate' || param?.kind === 'amount' || param?.kind === 'count';
      return { name, words: value => (single && typeof value === 'number' ? rateText((key, options) => String(i18n.t(key, { ...options, lng })), lng, module.currency, param, value)[0] : undefined) };
    }
    return undefined;
  };
  const windfall = (id: string): string | undefined => {
    for (const { id: country } of listAvailableJurisdictions()) {
      const found = windfallService.find(country, id);
      if (found) return [word(`tax:windfall.kinds.${found.kind}`), found.date, found.amount].join(' · ');
    }
    return undefined;
  };
  /** An id is the text's key, then the year or the day it is about */
  const reminder = (id: string): string | undefined => {
    const [key, about] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
    const title = `tax:reminders.items.${key}.title`;
    return key === 'windfall' ? windfall(about) : word(title) && String(i18n.t(title, { lng, year: about }));
  };
  const recorded = (id: string, service: typeof rentalYearService | typeof businessYearService): string | undefined => {
    for (const { id: country, taxYear } of listAvailableJurisdictions()) {
      for (const year of taxYear.supported(new Date().toISOString().slice(0, 10))) {
        const found = service.ofYear(country, year).find(record => record.id === id);
        if (found) return found.name;
      }
    }
    return undefined;
  };

  const label = (key: string, parent?: string): string => {
    // « amount » is a quantity for the operations of the portfolio, a sum of money here
    if (key === 'amount') return word('tax:prepare.amounts.value') ?? key;
    if (parent === 'amounts' || (RENTAL_FIELDS as readonly string[]).includes(key)) return word(`${subject.fields}${key}`) ?? word(`${FIELDS}${key}`) ?? key;
    return word(`${FIELDS}${key}`) ?? word(`${subject.fields}${key}`) ?? key;
  };
  const named = (key: string, value: string): string | undefined => {
    if (PERSON_KEYS.has(key)) return person(value);
    if (key === 'concept') return box(value);
    if (key === 'accountId') return db.getAccounts().find(account => account.id === value)?.name;
    if (key === 'liabilityId') return db.getLiabilities().find(liability => liability.id === value)?.name;
    if (key === 'propertyId' || key === 'instrumentId') return db.getInstruments().find(instrument => instrument.id === value)?.name;
    if (key === 'property') return recorded(value, rentalYearService);
    if (key === 'business') return recorded(value, businessYearService);
    if (key === 'windfallId') return windfall(value);
    if (key === 'reminderId') return reminder(value);
    if (key === 'path') return rate(value)?.name;
    if (PARTNER_WORDS[key]) {
      const partner = params.partner as { name?: unknown } | undefined;
      const name = typeof partner?.name === 'string' && partner.name ? partner.name : person(PARTNER_ID) ?? word('tax:earnedIncome.partner');
      return word(`${PARTNER_WORDS[key]}${value}`) && String(i18n.t(`${PARTNER_WORDS[key]}${value}`, { lng, name }));
    }
    const [kind, member] = typeof params.choice === 'string' ? params.choice.split(':') : [];
    if (key === 'choice') {
      const title = word(`tax:prepare.choices.${kind}.title`);
      return title && String(i18n.t(`tax:prepare.choices.${kind}.title`, { lng, name: person(member ?? SELF_ID) ?? member }));
    }
    if (key === 'option') return value === 'cheapest' ? word('tax:prepare.choices.best') : word(`tax:prepare.choices.${kind}.options.${value}`);
    return VALUE_KEYS[key]?.map(base => word(`${base}${value}`)).find(Boolean);
  };
  const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';
  const describe = (key: string, value: unknown): string => {
    if (Array.isArray(value)) return value.map(item => describe(key, item)).join(', ');
    if (typeof value === 'object' && value !== null) {
      return Object.entries(value).filter(([, part]) => !isEmpty(part)).map(([name, part]) => {
        // The id of an element of `people` is a person's
        const field = name === 'id' ? 'personId' : name;
        return `${label(field, key)}: ${describe(field, part)}`;
      }).join(' · ');
    }
    if (key === 'value' && typeof params.path === 'string') return rate(params.path)?.words(value) ?? String(value);
    if (typeof value === 'boolean') return word(`ai:actionCard.${value ? 'yes' : 'no'}`) ?? String(value);
    const text = named(key, String(value)) ?? String(value);
    return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}…` : text;
  };

  // An empty text removes a fact: it is shown as such
  return Object.entries(params).filter(([, value]) => value !== undefined && value !== null).map(([name, value]) => {
    const key = name === 'id' ? subject.id : name;
    return { label: label(key), values: Array.isArray(value) ? value.map(item => describe(key, item)) : [describe(key, value) || '—'] };
  });
}
