/**
 * Financial and total wealth, liquidity (Epic E34, TGLA-283), and the allocation tool: one currency, every class,
 * estimated assets apart.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { Position } from '../../../../src/types';
import { isFinancial, liquidityOf, shareOf, wealthBreakdown } from '../../../../src/services/portfolio/wealthBreakdown';
import { getAssetAllocationTool } from '../../../../src/services/ai/tools/portfolioTools';
import { portfolioService } from '../../../../src/services/portfolioService';
import { currencyService } from '../../../../src/services/currencyService';

const position = (overrides: Partial<Position>): Position => ({
  id: overrides.symbol ?? 'p', instrument: overrides.symbol ?? 'p', symbol: 'p', quantity: 1, avgCost: 0, lastPrice: 0, marketValue: 0,
  unrealizedPL: 0, unrealizedPLPercent: 0, currency: 'EUR', type: 'Equity', ...overrides,
} as Position);

const portfolio: Position[] = [
  position({ symbol: 'CW8', type: 'ETF', marketValue: 10_000, avgCost: 8_000, valuationMode: 'market' }),
  position({ symbol: 'EUR', type: 'Cash', marketValue: 5_000, avgCost: 5_000, valuationMode: 'market' }),
  position({ symbol: 'AU-NAPOLEON', type: 'PreciousMetal', marketValue: 2_000, avgCost: 1_500, valuationMode: 'reference' }),
  position({ symbol: 'PROPERTY-1', type: 'RealEstate', quantity: 0.5, marketValue: 150_000, avgCost: 280_000, valuationMode: 'manual' }),
  position({ symbol: 'VEHICLE-1', type: 'Vehicle', marketValue: 20_000, avgCost: 30_000, valuationMode: 'estimate' }),
  position({ symbol: 'UNLISTED-1', type: 'PrivateEquity', marketValue: 3_000, avgCost: 2_000, valuationMode: 'manual' }),
  position({ symbol: 'AAPL', type: 'Equity', currency: 'USD', marketValue: 1_000, avgCost: 500, valuationMode: 'market' }),
];

const EUR_PER_USD = 0.9;
const toBase = (amount: number, currency: string): number => (currency === 'USD' ? amount * EUR_PER_USD : amount);

afterEach(() => vi.restoreAllMocks());

describe('financial and estimated wealth', () => {
  it('counts market and metal prices as financial, the rest as estimated', () => {
    expect(portfolio.filter(isFinancial).map(p => p.symbol)).toEqual(['CW8', 'EUR', 'AU-NAPOLEON', 'AAPL']);
  });

  it('splits the value and keeps the cost of the financial part, in the base currency', () => {
    const wealth = wealthBreakdown(portfolio, toBase);
    expect(wealth.total).toBeCloseTo(190_900, 2);
    expect(wealth.financial).toBeCloseTo(17_900, 2);
    expect(wealth.estimated).toBeCloseTo(173_000, 2);
    // 8 000 + 5 000 + 1 500 + 500 × 0.9
    expect(wealth.financialCost).toBeCloseTo(14_950, 2);
  });

  it('sorts the wealth by how fast it can be sold', () => {
    expect(liquidityOf(portfolio[0])).toBe('liquid');
    expect(liquidityOf(portfolio[2])).toBe('semi_liquid');
    expect(liquidityOf(portfolio[3])).toBe('illiquid');
    expect(liquidityOf(position({ type: 'Other', valuationMode: 'manual' }))).toBe('semi_liquid');
    const { liquidity, total } = wealthBreakdown(portfolio, toBase);
    expect(liquidity.liquid).toBeCloseTo(15_900, 2);
    expect(liquidity.semi_liquid).toBeCloseTo(2_000, 2);
    expect(liquidity.illiquid).toBeCloseTo(173_000, 2);
    expect(Math.round(shareOf(liquidity.liquid, total))).toBe(8);
    expect(shareOf(1, 0)).toBe(0);
  });
});

describe('get_asset_allocation', () => {
  const run = (params: { currency?: string; includeUnquoted?: boolean }) => {
    vi.spyOn(portfolioService, 'getPositions').mockResolvedValue(portfolio);
    vi.spyOn(currencyService, 'getExchangeRates').mockResolvedValue({});
    vi.spyOn(currencyService, 'convertAmount').mockImplementation((amount, from) => toBase(amount, from));
    return getAssetAllocationTool.execute(params, { currency: 'EUR' } as never);
  };

  it('converts every position to the base currency and names every class', async () => {
    const result = await run({});
    expect(result.currency).toBe('EUR');
    expect(result.total).toBeCloseTo(190_900, 2);
    expect(result.allocation.map(item => item.assetClass)).toEqual(['RealEstate', 'Vehicles', 'ETFs', 'Cash', 'PrivateEquity', 'PreciousMetals', 'Equities']);
    expect(result.allocation.find(item => item.assetClass === 'Equities')?.value).toBe(900);
    expect(result.allocation.find(item => item.assetClass === 'RealEstate')).toMatchObject({ value: 150_000, estimatedValue: 150_000 });
    expect(result).toMatchObject({ financialWealth: 17_900, estimatedWealth: 173_000, liquidity: { liquid: 15_900, semi_liquid: 2_000, illiquid: 173_000 } });
  });

  it('leaves the estimated assets out on demand', async () => {
    const result = await run({ includeUnquoted: false });
    expect(result.total).toBeCloseTo(17_900, 2);
    expect(result.allocation.map(item => item.assetClass)).toEqual(['ETFs', 'Cash', 'PreciousMetals', 'Equities']);
    expect(result.allocation.reduce((sum, item) => sum + item.percentage, 0)).toBeCloseTo(100, 1);
  });
});
