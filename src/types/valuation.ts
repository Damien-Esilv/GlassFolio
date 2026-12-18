/**
 * Dated valuation history of an asset not priced by the market (Epic E34, TGLA-276).
 */

/** Where a dated value came from: typed by the user, estimated automatically, or "keep the value" confirmed. */
export type ValuationOrigin = 'entry' | 'estimate' | 'confirmed';

/** The value of one unit of an asset on a given day. */
export interface ValuationPoint {
    id: string;
    /** The asset it values (Instrument id) */
    instrumentId: string;
    /** Day the value applies to (ISO 8601, YYYY-MM-DD) */
    date: string;
    /** Value of one unit of the asset on that day, in `currency` */
    value: number;
    /** ISO 4217 code */
    currency: string;
    origin: ValuationOrigin;
    note?: string;
    createdAt: string;
    updatedAt?: string;
}
