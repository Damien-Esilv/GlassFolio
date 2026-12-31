/** The estates of the user's country, in the words of the page, for the tools that read or change them (Epic E60 — TGLA-436). */
import type { TextGroup } from '../../../config/textGroups';
import type { AIExecutionContext } from '../types';
import type { EstateSide } from '../../tax/estate/estate';
import { estateService, type EstateCase, type EstatePlace } from '../../tax/estate/estateService';
import { estateText, linesOf, type EstateFormat, type EstateText, type LineWords } from '../../tax/estate/estateWords';
import { reportText } from '../../tax/export/reportText';
import { getJurisdiction } from '../../tax/jurisdictions';
import { taxReportService } from '../../tax/taxReportService';
import { formatLocalizedDay } from '../../../utils/date';
import { TAX_TEXTS, translator, userFiscalProfile } from './fiscalTools';

/** What the estate tools answer with: the texts of the tax tools, and those of their page */
export const ESTATE_TEXTS: readonly TextGroup[] = [...TAX_TEXTS, 'estate'];

/** Where the user pays tax; null while they have not chosen. */
export const estatePlace = async (): Promise<EstatePlace | null> => taxReportService.resolveProfile(await userFiscalProfile());

export interface OpenEstates extends EstateFormat {
  place: EstatePlace;
  currency: string;
  language: string;
  cases: EstateCase[];
}

/** Every file, in the words of the page. */
export async function openEstates(place: EstatePlace, context?: AIExecutionContext): Promise<OpenEstates> {
  const cases = await estateService.list(place);
  const { t, language } = translator(context);
  const { currency } = getJurisdiction(place.jurisdiction);
  const { money, params } = reportText(t, language, currency, { rounded: true });
  return { place, currency, language, cases, t, money, params, date: day => formatLocalizedDay(day, language) };
}

/** A file, seen from the one who dies */
export interface SeenEstate {
  item: EstateCase;
  side: EstateSide;
  text: EstateText;
}

export const seenBy = (item: EstateCase, side: EstateSide, open: OpenEstates): SeenEstate => ({ item, side, text: estateText(item, side, open) });

/** The lists of a file whose lines have an id */
export const ESTATE_LISTS = ['people', 'assets', 'debts', 'contracts', 'gifts'] as const;
export type EstateList = typeof ESTATE_LISTS[number] | 'legacies';

/** What a line is called, one that was left out included. */
export function lineNames({ item, side, text }: SeenEstate): Record<EstateList, (id: string) => string | undefined> {
  const { file, known } = item;
  const words = linesOf(item, text);
  const named = <T extends { id: string }>(lines: readonly T[], say: (line: T) => LineWords) => (id: string): string | undefined => {
    const line = lines.find(one => one.id === id);
    return line && (say(line).name || undefined);
  };
  return {
    // Someone left out has no place in the file any more, only the name they were given
    people: id => text.person(id) || known.people.find(person => person.id === id)?.name || undefined,
    assets: named([...file.assets, ...known.assets], words.asset),
    debts: named([...file.debts, ...known.debts], words.debt),
    contracts: named([...file.contracts, ...known.contracts], words.contract),
    gifts: named([...file.gifts, ...known.gifts], words.gift),
    legacies: named(file.wishes[side]?.legacies ?? [], words.legacy),
  };
}
