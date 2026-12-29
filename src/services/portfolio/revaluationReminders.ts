/**
 * Reminders to update a value (Epic E34, TGLA-282). An asset valued by hand or estimated (property, object,
 * vehicle, unlisted holding…) asks for a fresh value every N months after the last one the user entered or
 * confirmed (or its purchase). The notification offers "Update", "Keep the value" and "Don't remind me again".
 *
 * Closing it changes nothing: each reminder has the due date in its dedupKey, so a dismissed one stays dismissed
 * (alertService keeps a tombstone) and the next one comes one interval later, never the next day. No state is
 * stored besides the asset's own choice (interval, or off).
 *
 * A piece of jewellery whose stones have no value is valued at its metal only: it gets one reminder to estimate
 * the stones.
 */
import type { Alert, Instrument, InstrumentType, RevaluationReminder } from '../../types';
import { instrumentTypeConfig } from '../../constants/instrumentTypes';
import { db } from '../db';
import { instrumentService } from '../instrumentService';
import { valuationModeOf } from './valuationMode';
import { confirmValuation, dayTime, getValuationPoints, localDay, recordValuation } from './valuationHistory';

/** Intervals offered in the asset's form; any other from 1 to 60 months is a custom one. */
export const REMINDER_INTERVALS: readonly number[] = [3, 6, 9, 12];
export const MIN_INTERVAL_MONTHS = 1;
export const MAX_INTERVAL_MONTHS = 60;

/** Once a year, unless the type has its own interval in the registry (reminderMonths). */
const FALLBACK_INTERVAL = 12;

export const defaultIntervalMonths = (type: InstrumentType): number => instrumentTypeConfig(type)?.reminderMonths ?? FALLBACK_INTERVAL;

export const isValidInterval = (months: number | undefined): months is number =>
    months !== undefined && Number.isInteger(months) && months >= MIN_INTERVAL_MONTHS && months <= MAX_INTERVAL_MONTHS;

/** True for an asset whose value comes from the user or an estimate: a quoted price needs no reminder. */
export function remindersApply(instrument: Pick<Instrument, 'type' | 'valuationMode'>): boolean {
    if (instrument.type === 'cash') return false;
    const mode = valuationModeOf(instrument);
    return mode === 'manual' || mode === 'estimate';
}

/** The asset's reminder: its own interval when valid, else the class default; off when the user stopped it. */
export function reminderOf(instrument: Pick<Instrument, 'type' | 'revaluationReminder'>): { intervalMonths: number; off: boolean } {
    const own = instrument.revaluationReminder;
    return {
        intervalMonths: isValidInterval(own?.intervalMonths) ? own.intervalMonths : defaultIntervalMonths(instrument.type),
        off: own?.off === true,
    };
}

/** What to store for a choice in the form: nothing when it is the default. */
export function reminderToStore(type: InstrumentType, choice: { intervalMonths: number; off: boolean }): RevaluationReminder | null {
    const interval = isValidInterval(choice.intervalMonths) && choice.intervalMonths !== defaultIntervalMonths(type) ? choice.intervalMonths : undefined;
    if (!choice.off && interval === undefined) return null;
    return { ...(interval !== undefined ? { intervalMonths: interval } : {}), ...(choice.off ? { off: true } : {}) };
}

/** The day N months after a day (the 31st becomes the last day of a shorter month), in UTC. */
export function addMonths(day: string, months: number): string {
    const [year, month, date] = day.split('-').map(Number);
    const target = new Date(Date.UTC(year, month - 1 + months, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(date, lastDay));
    return target.toISOString().slice(0, 10);
}

/** Whole months from one day to another. */
export function monthsBetween(from: string, to: string): number {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    return Math.max(0, (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0));
}

/**
 * The reminder due today or before: the last of base + k × interval (k ≥ 1) not after today, or null when the
 * first one has not come yet.
 */
export function dueDay(baseDay: string, intervalMonths: number, today: string): string | null {
    const todayTime = dayTime(today);
    let due: string | null = null;
    for (let k = 1; k <= 1200; k++) {
        const next = addMonths(baseDay, k * intervalMonths);
        if (dayTime(next) > todayTime) break;
        due = next;
    }
    return due;
}

/** The day of the last value the user gave or confirmed (an automatic estimate does not count), else of the purchase. */
export function lastUserValueDay(instrumentId: string, purchaseDay: string | undefined): string | undefined {
    const days = getValuationPoints(instrumentId).filter(point => point.origin !== 'estimate').map(point => point.date);
    if (purchaseDay) days.push(purchaseDay);
    return days.sort().at(-1);
}

/** Deduplication key of the reminder due on `due`. */
export const revaluationKey = (instrumentId: string, due: string): string => `revaluation-${instrumentId}-${due}`;
export const stonesKey = (instrumentId: string): string => `stones-value-${instrumentId}`;

/** True for a piece of jewellery with stones that have no value: its value is the metal's only. */
export function hasUnvaluedStones(instrument: Pick<Instrument, 'details'>): boolean {
    const details = instrument.details;
    return details?.kind === 'precious_metal' && details.form === 'jewellery' && (details.stones ?? []).some(stone => stone.value === undefined);
}

const revalueUrl = (instrumentId: string): string => `/positions?revalue=${encodeURIComponent(instrumentId)}`;

/** The first day each asset appears in a transaction (its purchase), by instrument id. */
export function firstPurchaseDays(): Map<string, string> {
    const firstBuy = new Map<string, string>();
    for (const tx of db.getUnifiedTransactions()) {
        const day = tx.transactionDate.slice(0, 10);
        const known = firstBuy.get(tx.instrumentId);
        if (!known || day < known) firstBuy.set(tx.instrumentId, day);
    }
    return firstBuy;
}

/** The first reminder day strictly after `today`. */
export function nextDueDay(baseDay: string, intervalMonths: number, today: string): string {
    let step = Math.max(1, Math.floor(monthsBetween(baseDay, today) / intervalMonths));
    let day = addMonths(baseDay, step * intervalMonths);
    while (day <= today) {
        step += 1;
        day = addMonths(baseDay, step * intervalMonths);
    }
    return day;
}

export interface ReminderStatus {
    /** The asset is valued by hand or estimated, so it can be reminded */
    applies: boolean;
    intervalMonths: number;
    off: boolean;
    /** Day of the last value the user entered or confirmed, else of the purchase */
    lastValueDay?: string;
    /** A reminder is due (or was dismissed) since that day */
    dueDay?: string;
    /** Day of the next reminder */
    nextDueDay?: string;
}

/** Where the reminders of an asset stand today. */
export function reminderStatus(instrument: Instrument, purchaseDay: string | undefined, today: string = localDay()): ReminderStatus {
    const applies = remindersApply(instrument);
    const { intervalMonths, off } = reminderOf(instrument);
    const lastValueDay = lastUserValueDay(instrument.id, purchaseDay);
    if (!applies || off || !lastValueDay) return { applies, intervalMonths, off, ...(lastValueDay ? { lastValueDay } : {}) };
    const due = dueDay(lastValueDay, intervalMonths, today);
    return { applies, intervalMonths, off, lastValueDay, ...(due ? { dueDay: due } : {}), nextDueDay: nextDueDay(lastValueDay, intervalMonths, today) };
}

/** The reminders due now for the assets held, for the alert engine. */
export function revaluationAlertCandidates(nowIso: string = new Date().toISOString()): Alert[] {
    const today = localDay(new Date(nowIso));
    const held = new Set(db.getPositions().filter(position => position.quantity > 0 && position.instrumentId).map(position => position.instrumentId as string));
    if (held.size === 0) return [];
    const firstBuy = firstPurchaseDays();

    const alerts: Alert[] = [];
    for (const instrument of db.getInstruments()) {
        if (!held.has(instrument.id)) continue;
        const name = instrument.name || instrument.marketIdentifier.symbol;
        if (remindersApply(instrument)) {
            const { intervalMonths, off } = reminderOf(instrument);
            const base = off ? undefined : lastUserValueDay(instrument.id, firstBuy.get(instrument.id));
            const due = base ? dueDay(base, intervalMonths, today) : null;
            if (base && due) {
                const months = monthsBetween(base, today);
                alerts.push({
                    id: `reval-${instrument.id}-${due}`,
                    type: 'info',
                    category: 'portfolio',
                    title: 'Time to update a value',
                    message: `${name} was last valued ${months} months ago.`,
                    titleKey: 'notifications:engine.revaluationTitle',
                    messageKey: 'notifications:engine.revaluation',
                    params: { asset: name, count: months, instrumentId: instrument.id },
                    date: nowIso,
                    read: false,
                    dedupKey: revaluationKey(instrument.id, due),
                    actionUrl: revalueUrl(instrument.id),
                    actionLabelKey: 'notifications:engine.revaluationUpdate',
                    quickActions: ['revaluation_keep', 'revaluation_off'],
                });
            }
        }
        if (hasUnvaluedStones(instrument)) {
            alerts.push({
                id: `stones-${instrument.id}`,
                type: 'info',
                category: 'portfolio',
                title: 'Stones without a value',
                message: `${name} counts its metal only: add the value of its stones.`,
                titleKey: 'notifications:engine.stonesValueTitle',
                messageKey: 'notifications:engine.stonesValue',
                params: { asset: name, instrumentId: instrument.id },
                date: nowIso,
                read: false,
                dedupKey: stonesKey(instrument.id),
                actionUrl: revalueUrl(instrument.id),
                actionLabelKey: 'notifications:engine.revaluationUpdate',
            });
        }
    }
    return alerts;
}

export type QuickActionResult = { success: true } | { success: false; error: 'instrument_not_found' | 'no_value' };

/** "Keep the value": the last value is confirmed today, so the next reminder is one interval away. */
export async function keepCurrentValue(instrumentId: string): Promise<QuickActionResult> {
    if (!db.getInstruments().some(item => item.id === instrumentId)) return { success: false, error: 'instrument_not_found' };
    if (getValuationPoints(instrumentId).length > 0) {
        confirmValuation(instrumentId);
        return { success: true };
    }
    // Never valued since its purchase: the value shown (the purchase price) is the one kept
    const position = db.getPositions().find(item => item.instrumentId === instrumentId && item.quantity > 0);
    if (!position || !(position.lastPrice > 0)) return { success: false, error: 'no_value' };
    recordValuation({ instrumentId, value: position.lastPrice, currency: position.currency || 'EUR', origin: 'confirmed' });
    return { success: true };
}

/** Sets the asset's reminder: an interval, or off ("Don't remind me again"). */
export async function setRevaluationReminder(instrumentId: string, choice: { intervalMonths?: number; off?: boolean }): Promise<QuickActionResult> {
    const instrument = db.getInstruments().find(item => item.id === instrumentId);
    if (!instrument) return { success: false, error: 'instrument_not_found' };
    const current = reminderOf(instrument);
    const next = { intervalMonths: choice.intervalMonths ?? current.intervalMonths, off: choice.off ?? current.off };
    await instrumentService.updateInstrument(instrumentId, { revaluationReminder: reminderToStore(instrument.type, next) });
    return { success: true };
}

export const revaluationReminderService = {
    keepCurrentValue,
    stopReminders: (instrumentId: string): Promise<QuickActionResult> => setRevaluationReminder(instrumentId, { off: true }),
    setRevaluationReminder,
};
