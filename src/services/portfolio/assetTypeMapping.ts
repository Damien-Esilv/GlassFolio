import type { Instrument, InstrumentType } from '../../types';
import { instrumentTypeConfig, type PositionAssetType } from '../../constants/instrumentTypes';
import { paperMetalOf } from '../../constants/paperMetals';

/**
 * Asset class shown in the app (positions, transactions) for an instrument type, read from the registry.
 * What an asset is says nothing about how it is priced: that is its valuation mode (valuationMode.ts).
 * No instrument (legacy rows), or a stored type the registry does not know: equity.
 */
export const instrumentTypeToPositionType = (type: InstrumentType | undefined): PositionAssetType =>
    instrumentTypeConfig(type)?.positionType ?? 'Equity';

/** True when an exchange-traded product holds physical metal ("paper gold"): counted with precious metals. */
export const isPaperMetal = (instrument: Pick<Instrument, 'type' | 'name' | 'marketIdentifier'> | undefined): boolean =>
    Boolean(instrument)
    && (instrument?.type === 'etf' || instrument?.type === 'fund')
    && paperMetalOf({ isin: instrument?.marketIdentifier.isin, symbol: instrument?.marketIdentifier.symbol, name: instrument?.name }) !== null;

/**
 * The class shown for an instrument: its type, except a gold or silver ETC, counted with precious metals
 * while it stays priced by the market (TGLA-277).
 */
export const instrumentPositionType = (instrument: Instrument | undefined): PositionAssetType =>
    isPaperMetal(instrument) ? 'PreciousMetal' : instrumentTypeToPositionType(instrument?.type);
