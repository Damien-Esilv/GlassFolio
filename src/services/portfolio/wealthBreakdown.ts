/**
 * Financial and total wealth (Epic E34, TGLA-283). Financial wealth is what has a market price: listed assets,
 * cash, and physical metals at the metal's price. The rest (property, objects, vehicles, unlisted holdings, any
 * value entered by hand) is estimated: it counts in the total, and the allocation can leave it out.
 *
 * Liquidity: what can be sold within days (cash and listed assets), what takes a little longer (physical metals,
 * anything else priced by hand), and what takes months (property, vehicles, objects, unlisted holdings).
 */
import type { Position } from '../../types';
import { getCanonicalAssetClass } from '../../constants/assetClasses';
import { isMarketValued, positionValuationMode } from './valuationMode';

export type Liquidity = 'liquid' | 'semi_liquid' | 'illiquid';

const ILLIQUID_CLASSES: ReadonlySet<string> = new Set(['RealEstate', 'Vehicles', 'Collectibles', 'PrivateEquity']);

/** True for a position valued at a market price (a listed price or a metal's price). */
export function isFinancial(position: Pick<Position, 'type' | 'valuationMode'>): boolean {
    const mode = positionValuationMode(position);
    return isMarketValued(mode) || mode === 'reference';
}

export function liquidityOf(position: Pick<Position, 'type' | 'valuationMode'>): Liquidity {
    if (ILLIQUID_CLASSES.has(getCanonicalAssetClass(position.type))) return 'illiquid';
    return isMarketValued(positionValuationMode(position)) ? 'liquid' : 'semi_liquid';
}

export interface WealthBreakdown {
    total: number;
    financial: number;
    estimated: number;
    /** Cost of the financial part, for its own performance */
    financialCost: number;
    liquidity: Record<Liquidity, number>;
}

/**
 * The split of the positions' value, in the base currency. `toBase` converts an amount from a position's
 * currency (the caller's rates).
 */
export function wealthBreakdown(positions: Position[], toBase: (amount: number, currency: string) => number): WealthBreakdown {
    const result: WealthBreakdown = { total: 0, financial: 0, estimated: 0, financialCost: 0, liquidity: { liquid: 0, semi_liquid: 0, illiquid: 0 } };
    for (const position of positions) {
        const currency = position.currency || 'EUR';
        const value = toBase(position.marketValue || 0, currency);
        result.total += value;
        result.liquidity[liquidityOf(position)] += value;
        if (isFinancial(position)) {
            result.financial += value;
            result.financialCost += toBase(position.quantity * position.avgCost, currency);
        } else {
            result.estimated += value;
        }
    }
    return result;
}

/** Share of a part in the total, in percent (0 when there is nothing). */
export const shareOf = (part: number, total: number): number => (total > 0 ? (part / total) * 100 : 0);

