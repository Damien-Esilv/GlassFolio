/** What the user reads before approving a change to an estate (Epic E60 — TGLA-436): the names and the words of the page. */
import type { AIExecutionContext, AIParameterSummary } from '../types';
import { HOUSEHOLD_CASE, estateService, type Relative } from '../../tax/estate/estateService';
import { everyoneIn } from '../../tax/estate/estateWords';
import { RELATIVE_TIES } from '../../tax/estate/relatives';
import { ISO_DAY } from '../../tax/export/reportText';
import { getJurisdiction, listAvailableJurisdictions } from '../../tax/jurisdictions';
import { estatePlace, lineNames, openEstates, seenBy, type EstateList } from './estateFiles';
import { previewText } from './previewText';

/** What each parameter is called on the page; `<list>.<parameter>` when a list has its own word */
const LABELS: Readonly<Record<string, string>> = {
  who: 'who.label', newRelative: 'who.newTitle', tie: 'who.tie', name: 'people.name', birthDate: 'people.birthDate', disabled: 'people.disabled',
  day: 'shares.day', union: 'situation.union', regime: 'situation.regime', leftToPartner: 'wishes.partner',
  unusedBands: 'situation.unusedIntro', threshold: 'situation.unusedThreshold', home: 'situation.unusedHome',
  people: 'people.title', relation: 'people.relation', parentId: 'people.parent', deceased: 'people.deceased', livesElsewhere: 'people.livesElsewhere', spared: 'people.spared',
  assets: 'assets.title', label: 'assets.name', kind: 'assets.kind', value: 'assets.value', gain: 'assets.gain', committed: 'assets.committedShort', owner: 'side.label', holder: 'side.label',
  debts: 'debts.title', 'debts.amount': 'debts.amount', insured: 'debts.insured', 'debts.assetId': 'debts.paidFor',
  contracts: 'contracts.title', contributions: 'contracts.contributions', lateContributions: 'contracts.lateContributions', split: 'contracts.split', beneficiaries: 'contracts.receivers', 'beneficiaries.share': 'contracts.shares',
  gifts: 'gifts.title', personId: 'gifts.to', date: 'gifts.date', amount: 'gifts.amount', familyCash: 'gifts.familyCash', extra: 'gifts.extra',
  legacies: 'wishes.legacies', assetId: 'wishes.asset', share: 'wishes.share',
  aims: 'aims.title', effort: 'aims.effort', giving: 'aims.giving', keep: 'aims.keep', first: 'aims.first',
};
const AMOUNTS: ReadonlySet<string> = new Set(['value', 'gain', 'amount', 'contributions', 'lateContributions', 'keep']);
/** Parts of a whole, between 0 and 1, whose name says that they are read in percent */
const PARTS: ReadonlySet<string> = new Set(['share', 'threshold', 'home']);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isRelative = (value: unknown): value is Relative => isRecord(value) && typeof value.name === 'string' && RELATIVE_TIES.some(tie => tie === value.tie);

export async function estatePreview(params: Record<string, unknown>, context?: AIExecutionContext): Promise<AIParameterSummary[]> {
  const place = await estatePlace() ?? { jurisdiction: listAvailableJurisdictions()[0].id };
  const open = await openEstates(place, context);
  const { t, money, date, language } = open;
  const everyone = everyoneIn(open.cases, t);
  const picked = everyone.find(({ who }) => who === params.who) ?? everyone[0];
  const { item, side } = isRelative(params.newRelative) ? { item: estateService.draft(place, params.newRelative), side: 'main' as const } : picked;
  const seen = seenBy(item, side, open);
  const { member, person, figures } = seen.text;
  const names = lineNames(seen);
  const { subdivision } = getJurisdiction(place.jurisdiction);

  /** The word of a choice; undefined when it is not one of them */
  const choice = (key: string): string | undefined => {
    const text = t(key);
    return text === key || key.endsWith(text) ? undefined : text;
  };
  const percent = (part: number, style: 'percent' | 'decimal'): string => new Intl.NumberFormat(language, { style, maximumFractionDigits: 2 }).format(style === 'percent' ? part : part * 100);
  /** One of the couple, or both of them */
  const owner = (who: string, both: string): string | undefined => (who === 'both' ? t(both) : who === 'main' || who === 'partner' ? member(who) : undefined);
  const relationOf = ({ relation, id }: Readonly<Record<string, unknown>>): unknown => relation ?? item.file.people.find(one => one.id === id)?.relation;

  const label = (key: string, parent?: string, around: Readonly<Record<string, unknown>> = {}): string => {
    if (key === 'id' && parent) return '';
    if (key === 'main' || key === 'partner') return member(key);
    if (key === 'region') return subdivision ? t(subdivision.labelKey) : key;
    if (key === 'of') return t(relationOf(around) === 'child' ? 'estate:people.parent' : 'estate:people.family');
    // What they commit to depends on what it is
    const committed = key === 'committed' ? choice(`estate:kinds.${place.jurisdiction}.${around.kind}.committed`) : undefined;
    if (committed) return committed;
    if (key === 'remove') return parent ? t('ai:actionCard.fields.remove') : item.id === HOUSEHOLD_CASE ? t('estate:who.reset') : t('estate:who.delete', { name: member('main') });
    const name = LABELS[`${parent}.${key}`] ?? LABELS[key];
    return name ? t(`estate:${name}`, figures) : key;
  };
  const value = (key: string, content: unknown, parent?: string): string | undefined => {
    if (typeof content === 'number') return AMOUNTS.has(key) ? money(content) : PARTS.has(key) ? percent(content, 'decimal') : undefined;
    if (key === 'beneficiaries' && isRecord(content) && typeof content.personId === 'string' && typeof content.share === 'number' && Object.keys(content).length === 2) {
      return `${person(content.personId) || content.personId} (${percent(content.share, 'percent')})`;
    }
    if (typeof content !== 'string') return undefined;
    if (ISO_DAY.test(content)) return date(content);
    switch (key) {
      case 'id': return parent && parent in names ? names[parent as EstateList](content) : undefined;
      case 'who': return everyone.find(({ who }) => who === content)?.name;
      case 'personId': case 'parentId': return person(content);
      case 'assetId': return names.assets(content);
      case 'of': return owner(content, 'estate:people.bothParents');
      case 'owner': case 'holder': return owner(content, 'estate:side.both');
      case 'union': return choice(`tax:household.statuses.${place.jurisdiction}.${content}`);
      case 'regime': return choice(`estate:regimes.${content}.name`);
      case 'region': return subdivision?.options().filter(({ id }) => id === content).map(({ labelKey, label: name }) => (labelKey ? t(labelKey) : name))[0];
      case 'tie': return choice(`tax:windfall.ties.${content}`);
      case 'relation': return choice(`estate:relations.${content}`);
      case 'kind': return choice(`estate:kinds.${place.jurisdiction}.${content}.name`);
      case 'leftToPartner': return choice(`estate:partnerChoices.${content}`);
      case 'effort': case 'giving': case 'first': return choice(`estate:aims.${key}s.${content}.name`);
      default: return undefined;
    }
  };
  return previewText(params, { label, value }, language);
}
