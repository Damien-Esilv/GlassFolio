/**
 * Valuation mode (E34, TGLA-275): how an asset gets its value, apart from what it is.
 *
 * An instrument stores a mode only when the user chose one; otherwise its type gives the default, so the
 * instruments saved before E34 keep their behaviour without a migration: `other` and `bond` were priced by hand,
 * everything else by the market.
 */
import type { Instrument, InstrumentType, Position, ValuationMode } from '../../types';

export const VALUATION_MODES: readonly ValuationMode[] = ['market', 'reference', 'estimate', 'manual'];

/** Modes that have an engine today: `reference` values precious metals (TGLA-277), `estimate` vehicles (TGLA-280). */
const IMPLEMENTED_MODES: ReadonlySet<ValuationMode> = new Set<ValuationMode>(['market', 'manual', 'reference', 'estimate']);

/** Modes that make sense for each type, the default first. */
const MODES_BY_TYPE: Record<InstrumentType, readonly ValuationMode[]> = {
    stock: ['market', 'manual'],
    etf: ['market', 'manual'],
    fund: ['market', 'manual'],
    crypto: ['market', 'manual'],
    cash: ['market'],
    bond: ['manual', 'market'],
    other: ['manual'],
    precious_metal: ['manual', 'reference'],
    // The local price estimate of a property comes with TGLA-279
    real_estate: ['manual'],
    // A vehicle follows its depreciation curve unless the user prefers values entered by hand
    vehicle: ['estimate', 'manual'],
    collectible: ['manual'],
    private_equity: ['manual'],
};

/** The modes a user can pick for this type today, the default first. */
export function availableValuationModes(type: InstrumentType): ValuationMode[] {
    return (MODES_BY_TYPE[type] ?? ['manual']).filter(mode => IMPLEMENTED_MODES.has(mode));
}

/** The mode a type gets when the user chose none. */
export function defaultValuationMode(type: InstrumentType | undefined): ValuationMode {
    if (type === undefined) return 'market';
    return availableValuationModes(type)[0] ?? 'manual';
}

/** True when this mode can be chosen for this type today. */
export function isValuationModeAllowed(type: InstrumentType, mode: ValuationMode): boolean {
    return availableValuationModes(type).includes(mode);
}

/** The instrument's mode: its own choice when still allowed for its type, else the default of its type. */
export function valuationModeOf(instrument: Pick<Instrument, 'type' | 'valuationMode'> | undefined): ValuationMode {
    if (!instrument) return 'market';
    const chosen = instrument.valuationMode;
    return chosen && isValuationModeAllowed(instrument.type, chosen) ? chosen : defaultValuationMode(instrument.type);
}

/**
 * A position's mode. Positions built before E34 carry none: "Other" was priced by hand, the rest by the market.
 * Cash has no price at all and counts as market (its value is its quantity).
 */
export function positionValuationMode(position: Pick<Position, 'type' | 'valuationMode'>): ValuationMode {
    if (position.valuationMode) return position.valuationMode;
    return position.type === 'Other' ? 'manual' : 'market';
}

/** True when the value comes from a market data provider (and so from a ticker). */
export const isMarketValued = (mode: ValuationMode): boolean => mode === 'market';
