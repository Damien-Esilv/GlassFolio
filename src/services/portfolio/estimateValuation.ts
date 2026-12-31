/**
 * Mode `estimate` (Epic E34): a value worked out without a market price, from what is known of the asset.
 * Vehicles follow their depreciation curve (TGLA-280). The estimate starts from the latest value the user
 * entered or confirmed, else from the purchase price; the daily estimates kept in the history are never a
 * starting point themselves.
 */
import type { Instrument, UnifiedTransaction, ValuationPoint } from '../../types';
import { dayTime, latestValuation, localDay, toDay } from './valuationHistory';
import { ageStart, curveOf, estimateVehicleValue, vehicleDetailsOf } from './vehicleValuation';

export interface EstimatedValue {
    /** Value of one unit on the day */
    value: number;
    /** Currency of the starting value (an entered value or the purchase) */
    currency: string;
}

/** The value a user gave (entered or confirmed): what an estimate starts from. */
export function userAnchor(points: ValuationPoint[], atTime: number = Date.now()): ValuationPoint | undefined {
    return latestValuation(points.filter(point => point.origin !== 'estimate'), atTime);
}

/** The first purchase of the asset: its day, unit price and currency (the account's, unless the row says another). */
export function firstPurchase(transactions: readonly UnifiedTransaction[], instrumentId: string, accountCurrency: string, accountId?: string):
    { day: string; unitPrice: number; currency: string } | null {
    let first: { day: string; unitPrice: number; currency: string } | null = null;
    for (const tx of transactions) {
        if (tx.instrumentId !== instrumentId || tx.type !== 'BUY' || (accountId && tx.accountId !== accountId)) continue;
        const day = toDay(tx.transactionDate);
        const unitPrice = parseFloat(tx.priceUnit ?? '');
        if (!day || !Number.isFinite(unitPrice) || unitPrice <= 0) continue;
        if (!first || day < first.day) first = { day, unitPrice, currency: (tx.originalCurrency || accountCurrency).toUpperCase() };
    }
    return first;
}

/** The estimated value of one unit of an asset on a day, or null when it has no estimate engine or no start. */
export function estimateUnitValue(input: {
    instrument: Pick<Instrument, 'type' | 'details'>;
    points: ValuationPoint[];
    purchase: { day: string; unitPrice: number; currency: string } | null;
    on?: string;
}): EstimatedValue | null {
    if (input.instrument.type !== 'vehicle') return null;
    const on = input.on ?? localDay();
    const vehicle = vehicleDetailsOf(input.instrument);
    const anchor = userAnchor(input.points, dayTime(on));
    const start = input.purchase ? ageStart(input.purchase.day, vehicle?.year) : anchor && vehicle?.year ? `${vehicle.year}-01-01` : null;
    if (!start) return null;
    if (anchor) {
        return { value: estimateVehicleValue({ anchorValue: anchor.value, anchorDay: anchor.date, startDay: start, curve: curveOf(vehicle), on }), currency: anchor.currency };
    }
    if (!input.purchase) return null;
    return {
        value: estimateVehicleValue({ anchorValue: input.purchase.unitPrice, anchorDay: input.purchase.day, startDay: start, curve: curveOf(vehicle), on }),
        currency: input.purchase.currency,
    };
}
