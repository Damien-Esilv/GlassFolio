/**
 * What the user reads before approving a change to their return (Epic E58 — TGLA-385): people, accounts and boxes by
 * their name, options in the words of the page. Every parameter received is shown, a word this file does not know as it
 * came: nothing is approved without being seen.
 */
import i18n from 'i18next';
import type { AIExecutionContext, AIParameterSummary } from '../types';
import { db } from '../../db';
import { JOINT_ID, PARTNER_ID, SELF_ID } from '../../tax/household/household';
import { householdService } from '../../tax/household/householdService';
import { listAvailableJurisdictions } from '../../tax/jurisdictions';
import { listRegistryBoxes } from '../../tax/registry/loadRegistry';
import { RENTAL_FIELDS } from '../../tax/rental/rentalYear';
import { rentalYearService } from '../../tax/rental/rentalYearService';

const MAX_TEXT_LENGTH = 160;
const FIELDS = 'ai:actionCard.fields.';

/** Where the words of a parameter's values are, when they are not free text */
const VALUE_KEYS: Readonly<Record<string, readonly string[]>> = {
  status: ['tax:household.statuses.FR.'],
  relation: ['tax:household.relations.'],
  care: ['tax:household.cares.'],
  schooling: ['tax:household.schoolingLevels.'],
  filing: ['tax:prepare.choices.filing.options.'],
  kind: ['tax:rental.kinds.', 'tax:earnedIncome.kinds.'],
  nature: ['tax:earnedIncome.natures.', 'tax:earnedIncome.pensionNatures.'],
  source: ['tax:earnedIncome.sources.'],
  step: ['tax:prepare.steps.'],
};
const PERSON_KEYS: ReadonlySet<string> = new Set(['memberId', 'holderId', 'personId', 'notDependants']);

export function declarationPreview(params: Record<string, unknown>, context?: AIExecutionContext): AIParameterSummary[] {
  const lng = context?.language ?? i18n.language;
  const word = (key: string): string | undefined => (i18n.exists(key, { lng }) ? String(i18n.t(key, { lng })) : undefined);

  const person = (id: string): string | undefined => {
    if (id === SELF_ID) return word('tax:earnedIncome.you');
    if (id === JOINT_ID) return word('tax:household.joint');
    const known = householdService.members().find(member => member.id === id);
    return known ? known.name || word(id === PARTNER_ID ? 'tax:earnedIncome.partner' : 'tax:earnedIncome.memberUnnamed') : undefined;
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
  const property = (id: string): string | undefined => {
    for (const { id: country, taxYear } of listAvailableJurisdictions()) {
      for (const year of taxYear.supported(new Date().toISOString().slice(0, 10))) {
        const found = rentalYearService.ofYear(country, year).find(rental => rental.id === id);
        if (found) return found.name;
      }
    }
    return undefined;
  };

  const label = (key: string): string => {
    // « amount » is a quantity for the operations of the portfolio, a sum of money here
    if (key === 'amount') return word('tax:prepare.amounts.value') ?? key;
    if ((RENTAL_FIELDS as readonly string[]).includes(key)) return word(`tax:rental.fields.${key}`) ?? key;
    return word(`${FIELDS}${key}`) ?? key;
  };
  const named = (key: string, value: string): string | undefined => {
    if (PERSON_KEYS.has(key)) return person(value);
    if (key === 'concept') return box(value);
    if (key === 'accountId') return db.getAccounts().find(account => account.id === value)?.name;
    if (key === 'propertyId') return db.getInstruments().find(instrument => instrument.id === value)?.name;
    if (key === 'property') return property(value);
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
        return `${label(field)}: ${describe(field, part)}`;
      }).join(' · ');
    }
    if (typeof value === 'boolean') return word(`ai:actionCard.${value ? 'yes' : 'no'}`) ?? String(value);
    const text = named(key, String(value)) ?? String(value);
    return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}…` : text;
  };

  // An empty text removes a fact: it is shown as such
  return Object.entries(params).filter(([, value]) => value !== undefined && value !== null).map(([name, value]) => {
    const key = name === 'id' ? 'property' : name;
    return { label: label(key), values: Array.isArray(value) ? value.map(item => describe(key, item)) : [describe(key, value) || '—'] };
  });
}
