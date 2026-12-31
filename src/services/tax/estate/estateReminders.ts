/**
 * The dates of an estate as reminders (Epic E60 — TGLA-435, TGLA-442): a gift that can be made again, what a birthday
 * ends, the last weeks of a tax year. For the household, and for every relative whose file was typed. The page of the
 * estate says its dates with the same words.
 */
import { addDays, addYears } from '../engine/levers';
import { getJurisdiction } from '../jurisdictions';
import { OPEN_DAYS, type TaxReminder } from '../reminders/reminders';
import type { EstateSide } from './estate';
import { estateDates, sharedDates, valueDates, type SharedDate, type WorkedDate } from './estateDates';
import { estateService, hasHappened, HOUSEHOLD_CASE, whoOf, type EstateCase, type EstatePlace } from './estateService';

/** A contract to open or a gift to prepare takes time; what is known already is only said in its last weeks */
const AHEAD_DAYS = 365;
const LAST_WEEKS_DAYS = 60;
/** On its page, as long as the longest delay of these laws */
const PAGE_YEARS = 15;

type Named = Pick<EstateCase, 'id' | 'file' | 'self'>;

/** Those without a name of their own here are told by a word (`peopleInWords`) */
const memberMark = ({ id, file }: Named, side: EstateSide): string =>
    (id === HOUSEHOLD_CASE ? side === 'main' ? '@you' : file.partner?.name || '@partner' : file[side]?.name || '@someone');
const listed = (names: readonly string[]): string => [...new Set(names)].join(', ');

/** A date in the shape of a reminder. `alone`: said on their own page, where nobody else can be meant. */
export function dateReminder(item: Named, date: WorkedDate, { alone = false, nameOf }: { alone?: boolean; nameOf?: (personId: string) => string } = {}): TaxReminder {
    const { id, key, day, by, from, people, params, amount, saving, after, tax, officialUrl } = date;
    const who = from.map(side => memberMark(item, side));
    const name = (personId: string): string => (personId === item.self ? '@you' : nameOf?.(personId) || item.file.people.find(person => person.id === personId)?.name || '@someone');
    return {
        id: `${item.id}:${id}`, key, late: false, ahead: true, page: `/tax/estate?step=savings&who=${whoOf(item.id, from[0])}`, officialUrl,
        params: {
            ...params, ...(amount === undefined ? {} : { amount: Math.round(amount) }),
            ...(alone || (who.length === 1 && who[0] === '@you') ? {} : { who: listed(who) }), ...(people.length === 0 ? {} : { name: listed(people.map(name)) }),
        },
        // Something can only be done before the last day when it saves something
        ...(by && saving !== undefined ? { by } : { since: day }),
        ...(saving === undefined ? {} : { saving: Math.round(saving) }), ...(after ? { after } : {}),
        ...(tax ? { tax: { before: Math.round(tax.before), after: Math.round(tax.after) } } : {}),
    };
}

/** What the page of an estate says of the years to come. */
export function datesAhead(item: Named, side: EstateSide, today: string, nameOf: (personId: string) => string): TaxReminder[] {
    const { file } = item;
    if (hasHappened(file)) return [];
    const { estate } = getJurisdiction(file.jurisdiction);
    return estateDates(estate, file, side, today, file.day ?? addYears(today, PAGE_YEARS)).map(date => dateReminder(item, date, { alone: !file.partner, nameOf }));
}

const isNear = ({ day, by, lastWeeks }: SharedDate, today: string): boolean =>
    (by ? today <= by && today >= addDays(day, -(lastWeeks ? LAST_WEEKS_DAYS : AHEAD_DAYS)) : today >= day && today <= addDays(day, OPEN_DAYS));

/** `wanted`: reminders that are not done yet. */
export async function estateReminders(place: EstatePlace, today: string, wanted: (id: string, by?: string) => boolean): Promise<TaxReminder[]> {
    const { estate } = getJurisdiction(place.jurisdiction);
    const near = (item: EstateCase): SharedDate[] => (hasHappened(item.file) ? [] : sharedDates(estate, item.file, 'main', today)
        .filter(date => isNear(date, today) && wanted(`${item.id}:${date.id}`, date.ways ? date.by : undefined)));
    // The accounts are long to read: only when there is a date to work out
    if (!estateService.outline(place).some(item => near(item).length > 0)) return [];
    return (await estateService.list(place)).flatMap(item => near(item).flatMap(date => valueDates(estate, item.file, date.from[0], [date]).map(worked => dateReminder(item, worked))));
}
