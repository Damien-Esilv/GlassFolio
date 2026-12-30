/**
 * What time changes for an estate (Epic E60 — TGLA-442). Each country says which days matter; what one is worth is what
 * its ways to pay less save on its two sides, and what a death would cost the day before, then that day.
 */
import { addDays } from '../engine/levers';
import { round2 } from '../engine/report';
import { estimateEstate, isInForce, otherSide, totalTax, viewOf, type EstateDate, type EstateFile, type EstateGift, type EstateSide, type EstateSpec } from './estate';
import { keyOf, NOTICEABLE, workOut, type EstateSaving, type WorkedOut } from './estateSavings';
import { amountsOf } from './sharing';

/** A day for everyone it concerns: two parents who gave together, two children who come of age together. */
export interface SharedDate extends Omit<EstateDate, 'personId'> {
    /** The same from one visit to the next */
    id: string;
    /** The last day for what it ends */
    by?: string;
    /** Who of the couple it is about, then who receives */
    from: readonly EstateSide[];
    people: readonly string[];
}

export interface WorkedDate extends Pick<SharedDate, 'id' | 'key' | 'day' | 'by' | 'from' | 'people' | 'amount' | 'params' | 'officialUrl'>, Pick<EstateSaving, 'about' | 'after'> {
    /** What acting on the right side of the day saves */
    saving?: number;
    /** What a death costs the day before, then that day, when nothing is done */
    tax?: { before: number; after: number };
}

/** The gifts of one day to one person get old together. */
export const giftDays = (gifts: EstateFile['gifts']): Array<Pick<EstateGift, 'personId' | 'date'>> =>
    [...new Map(gifts.map(({ personId, date }) => [`${personId}:${date}`, { personId, date }])).values()];

/** Below this, the same money between one person more, or one less, is only rounded another way */
const WORTH_SAYING = 10;

const added = <T>(list: readonly T[], one: T | undefined): readonly T[] => (one === undefined || list.includes(one) ? list : [...list, one]);

/** What can still be done is said with its last day, the eve */
const saidOn = ({ day, by, ways }: Pick<SharedDate, 'day' | 'by' | 'ways'>): string => (ways && by) || day;

/** Every day that matters in a file, the soonest first: some are past, and some may change nothing. */
export function sharedDates(spec: EstateSpec, file: EstateFile, side: EstateSide, today: string): SharedDate[] {
    const found = new Map<string, Omit<SharedDate, 'id'>>();
    for (const from of file.partner ? [side, otherSide(side)] : [side]) {
        for (const { personId, ...date } of spec.dates(viewOf(file, from, today))) {
            const same = [date.key, date.day, JSON.stringify(date.params)].join();
            const known = found.get(same) ?? { ...date, amount: undefined, from: [], people: [] };
            const amount = date.amount === undefined ? known.amount : (known.amount ?? 0) + date.amount;
            found.set(same, { ...known, amount, from: added(known.from, from), people: added(known.people, personId) });
        }
    }
    return [...found.values()]
        .map(date => ({ ...date, id: [date.key, date.from.join('+'), date.people.join('+'), date.day].join(':'), ...(date.closes ? { by: addDays(date.day, -1) } : {}) }))
        .sort((one, other) => saidOn(one).localeCompare(saidOn(other)) || one.id.localeCompare(other.id));
}

/** What these days are worth; those that change nothing for the file are left out. */
export function valueDates(spec: EstateSpec, file: EstateFile, side: EstateSide, dates: readonly SharedDate[]): WorkedDate[] {
    const once = <T>(work: (day: string) => T): ((day: string) => T) => {
        const known = new Map<string, T>();
        return day => {
            const value = known.get(day) ?? work(day);
            known.set(day, value);
            return value;
        };
    };
    const only = [...new Set(dates.flatMap(({ ways = [] }) => ways))];
    // What is only voted for later is also worked out: it saves nothing until it starts
    const possible = (on: string, seenOn: string): WorkedOut[] => workOut(spec, file, side, on, { only, seenOn }).filter(way => isInForce(way, on));
    // Both sides of a day are seen from that day: a birthday also changes what doing nothing costs
    const [before, since] = [once(day => possible(addDays(day, -1), day)), once(day => possible(day, day))];
    const taxOn = once(day => totalTax(estimateEstate(spec, file, side, day)));

    /** What its ways save on the better side of the day, and no longer, or not yet, on the other */
    const worthOf = ({ day, ways = [], closes, lost, amount: concerned = 0 }: SharedDate): { saving: number; amount: number; way: WorkedOut } | undefined => {
        const [open, shut] = (closes ? [before, since] : [since, before]).map(waysOf => waysOf(day).filter(({ id }) => ways.includes(id)));
        return open.map(way => {
            const other = shut.find(found => keyOf(found) === keyOf(way));
            const saved = (found: WorkedOut | undefined): number => found?.tax?.saving ?? 0;
            const given = (found: WorkedOut | undefined): number => amountsOf(found?.given ?? []);
            return {
                way, saving: round2(lost ? lost({ saved: saved(way), given: given(way), cost: way.cost ?? 0 }, concerned) : saved(way) - saved(other)), amount: round2(given(way) - given(other)),
            };
        }).sort((one, other) => other.saving - one.saving)[0];
    };

    return dates.flatMap((date): WorkedDate[] => {
        const { id, key, day, by, from, people, params, officialUrl, ways, closes, itself } = date;
        const worth = ways && worthOf(date);
        const saving = worth && worth.saving >= WORTH_SAYING ? worth.saving : undefined;
        const tax = itself ? { before: taxOn(addDays(day, -1)), after: taxOn(day) } : undefined;
        const changes = tax !== undefined && Math.abs(tax.after - tax.before) >= NOTICEABLE;
        const amount = date.amount ?? worth?.amount ?? 0;
        // What ends is only a loss when it would have saved something; the rest is worth knowing whatever there is to give
        const isKnown = !(closes && ways) && (date.amount ?? 0) > 0;
        if (saving === undefined && !changes && !isKnown) return [];
        return [{
            id, key, day, from, people, officialUrl, ...(by ? { by } : {}), ...(params ? { params } : {}), ...(amount > 0 ? { amount } : {}),
            ...(saving === undefined ? {} : { saving }), ...(changes ? { tax } : {}),
            ...(saving !== undefined && worth?.way.about ? { about: worth.way.about } : {}), ...(saving !== undefined && worth?.way.after ? { after: worth.way.after } : {}),
        }];
    });
}

/** The days to come until `until`, with what each is worth. */
export const estateDates = (spec: EstateSpec, file: EstateFile, side: EstateSide, today: string, until: string): WorkedDate[] =>
    valueDates(spec, file, side, sharedDates(spec, file, side, today).filter(({ day }) => day > today && day <= until));
