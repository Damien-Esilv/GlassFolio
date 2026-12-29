import { AIToolDefinition } from '../types';
import { portfolioService } from '../../portfolioService';
import { currencyService } from '../../currencyService';
import { getCanonicalAssetClass } from '../../../constants/assetClasses';
import { isFinancial, wealthBreakdown, type Liquidity } from '../../portfolio/wealthBreakdown';

export const getPortfolioSummaryTool: AIToolDefinition<
  { currency?: string },
  {
    totalValue: number;
    totalInvested: number;
    totalPL: number;
    totalPLPercent: number;
    currency: string;
    positionsCount: number;
  }
> = {
  name: 'get_portfolio_summary',
  description:
    'Get an overall financial summary of the user portfolio (net wealth, cost basis, unrealized profit/loss, and position count).',
  parameters: {
    type: 'object',
    properties: {
      currency: {
        type: 'string',
        description: 'Base currency for calculation, e.g. EUR, USD. Defaults to EUR.',
      },
    },
  },
  execute: async (params, context) => {
    const baseCurrency = params.currency || context?.currency || 'EUR';
    const summary = await portfolioService.getDashboardSummary('1Y', baseCurrency);
    const positions = await portfolioService.getPositions();

    return {
      totalValue: summary.totalValue,
      totalInvested: summary.totalCost,
      totalPL: summary.totalPL,
      totalPLPercent: summary.plPercent,
      currency: baseCurrency,
      positionsCount: positions.length,
    };
  },
};

export interface AssetAllocationItem {
  /** Canonical class: Equities, ETFs, Crypto, Cash, Bonds, PreciousMetals, RealEstate, Collectibles, Vehicles, PrivateEquity, Other */
  assetClass: string;
  value: number;
  percentage: number;
  /** Part of the value entered by hand or estimated (property, objects, vehicles, unlisted holdings) */
  estimatedValue: number;
}

export const getAssetAllocationTool: AIToolDefinition<
  { currency?: string; includeUnquoted?: boolean },
  { currency: string; total: number; financialWealth: number; estimatedWealth: number; liquidity: Record<Liquidity, number>; allocation: AssetAllocationItem[] }
> = {
  name: 'get_asset_allocation',
  description:
    'Get the allocation of the wealth by asset class (Equities, ETFs, Crypto, Cash, Bonds, PreciousMetals, RealEstate, Collectibles, ' +
    'Vehicles, PrivateEquity, Other), converted to one currency, with the financial wealth (assets with a market price), the ' +
    'estimated wealth (values entered by hand or estimated) and the liquidity (days, weeks, months to sell). ' +
    'Set includeUnquoted to false to leave the estimated assets out of the allocation.',
  parameters: {
    type: 'object',
    properties: {
      currency: {
        type: 'string',
        description: 'Base currency, e.g. EUR, USD.',
      },
      includeUnquoted: {
        type: 'boolean',
        description: 'Include assets valued by hand or estimated in the allocation (default true).',
      },
    },
  },
  execute: async (params, context) => {
    const baseCurrency = (params.currency || context?.currency || 'EUR').toUpperCase();
    const positions = await portfolioService.getPositions();
    const rates = await currencyService.getExchangeRates([...new Set(positions.map(p => p.currency || 'EUR'))], baseCurrency);
    const toBase = (amount: number, from: string): number => currencyService.convertAmount(amount, from, baseCurrency, rates);
    const wealth = wealthBreakdown(positions, toBase);
    const round = (value: number): number => Math.round(value * 100) / 100;

    const byClass = new Map<string, { value: number; estimated: number }>();
    for (const pos of positions) {
      const financial = isFinancial(pos);
      if (!financial && params.includeUnquoted === false) continue;
      const assetClass = getCanonicalAssetClass(pos.type);
      const value = toBase(pos.marketValue || 0, pos.currency || 'EUR');
      const entry = byClass.get(assetClass) ?? { value: 0, estimated: 0 };
      entry.value += value;
      if (!financial) entry.estimated += value;
      byClass.set(assetClass, entry);
    }
    const total = [...byClass.values()].reduce((sum, entry) => sum + entry.value, 0);
    const allocation = [...byClass.entries()]
      .map(([assetClass, entry]) => ({
        assetClass,
        value: round(entry.value),
        percentage: total > 0 ? Math.round((entry.value / total) * 10000) / 100 : 0,
        estimatedValue: round(entry.estimated),
      }))
      .sort((a, b) => b.value - a.value);

    return {
      currency: baseCurrency,
      total: round(total),
      financialWealth: round(wealth.financial),
      estimatedWealth: round(wealth.estimated),
      liquidity: { liquid: round(wealth.liquidity.liquid), semi_liquid: round(wealth.liquidity.semi_liquid), illiquid: round(wealth.liquidity.illiquid) },
      allocation,
    };
  },
};
