import type { Instrument, InstrumentType } from '../../types';
import { paperMetalOf } from '../../constants/paperMetals';

/** Asset class shown for a position and carried by a transaction. */
export type PositionAssetType =
    | 'Equity' | 'ETF' | 'Crypto' | 'Cash' | 'Other'
    | 'Bond' | 'PreciousMetal' | 'RealEstate' | 'Collectible' | 'Vehicle' | 'PrivateEquity';

/**
 * Single mapping from an instrument type to the asset class shown in the app (positions, transactions).
 * What an asset is says nothing about how it is priced: that is its valuation mode (valuationMode.ts).
 * No instrument (legacy rows): equity.
 */
export const instrumentTypeToPositionType = (type: InstrumentType | undefined): PositionAssetType => {
    switch (type) {
        case undefined: return 'Equity';
        case 'stock': return 'Equity';
        case 'etf':
        case 'fund': return 'ETF';
        case 'crypto': return 'Crypto';
        case 'cash': return 'Cash';
        case 'bond': return 'Bond';
        case 'precious_metal': return 'PreciousMetal';
        case 'real_estate': return 'RealEstate';
        case 'collectible': return 'Collectible';
        case 'vehicle': return 'Vehicle';
        case 'private_equity': return 'PrivateEquity';
        case 'other': return 'Other';
        default: return 'Equity';
    }
};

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
