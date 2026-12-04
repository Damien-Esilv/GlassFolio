import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ASSET_CLASSES_CONFIG,
  ASSET_CLASSES,
  DEFAULT_OTHER_CONFIG,
  getAssetClassConfig,
  getCanonicalAssetClass,
  isAssetClassMatch,
} from '../../../src/constants/assetClasses';
import { positions as mockPositions } from '../../../src/services/mockData';

describe('Asset Classes & Allocation Configuration', () => {
  it('includes Other in ASSET_CLASSES_CONFIG with dedicated cyan theme token', () => {
    const other = ASSET_CLASSES_CONFIG.find(c => c.id === 'Other');
    expect(other).toBeDefined();
    expect(other?.i18nKey).toBe('other');
    expect(other?.hex).toBe('var(--color-accent-cyan)');
    expect(other?.color).toBe('accent-cyan');
    expect(ASSET_CLASSES).toContain('Other');
  });

  it('correctly maps variations of other/autre to canonical Other', () => {
    const variations = ['Other', 'other', 'Autre', 'autre', 'Divers', 'divers', 'Commodity'];
    variations.forEach(type => {
      expect(getCanonicalAssetClass(type)).toBe('Other');
      expect(isAssetClassMatch(type, 'Other')).toBe(true);
    });
  });

  it('assigns deterministic theme colors for custom unlisted asset classes', () => {
    const customConfig = getAssetClassConfig('CustomPreciousMetals');
    expect(customConfig).toBeDefined();
    expect(customConfig.hex).toContain('var(--color-accent-');
    expect(customConfig.id).toBe('CustomPreciousMetals');
  });

  it('demo mode: contains only Equities, ETFs, Crypto and Cash, no Other', () => {
    const typesInDemo = new Set(mockPositions.map(p => getCanonicalAssetClass(p.type)));
    expect(typesInDemo.has('Other')).toBe(false);
    expect(typesInDemo.has('Equities')).toBe(true);
    expect(typesInDemo.has('ETFs')).toBe(true);
    expect(typesInDemo.has('Crypto')).toBe(true);
    expect(typesInDemo.has('Cash')).toBe(true);
  });

  it('when an Other asset exists, it dynamically adds itself with its own color and label', () => {
    const positionsWithOther = [
      ...mockPositions,
      {
        id: 'gold-1',
        instrument: 'Lingot Or 50g',
        symbol: 'GOLD',
        quantity: 1,
        avgCost: 3500,
        lastPrice: 4000,
        marketValue: 4000,
        unrealizedPL: 500,
        unrealizedPLPercent: 14.28,
        currency: 'EUR',
        type: 'Other',
        source: 'Coffre',
      },
    ];

    const total = positionsWithOther.reduce((sum, p) => sum + p.marketValue, 0);
    const classTotals: Record<string, number> = {};
    positionsWithOther.forEach(p => {
      const canonicalId = getCanonicalAssetClass(p.type);
      classTotals[canonicalId] = (classTotals[canonicalId] || 0) + p.marketValue;
    });

    const breakdown = Object.entries(classTotals).map(([assetClassId, val]) => {
      const config = getAssetClassConfig(assetClassId);
      return {
        type: assetClassId,
        value: val,
        percentage: (val / total) * 100,
        color: config?.hex,
      };
    });

    const otherEntry = breakdown.find(b => b.type === 'Other');
    expect(otherEntry).toBeDefined();
    expect(otherEntry?.color).toBe('var(--color-accent-cyan)');
    expect(otherEntry?.percentage).toBeGreaterThan(0);
  });

  it('gives real estate, bonds and the other E34 classes their own entry, label and accent token (TGLA-275)', () => {
    const expected: Record<string, string> = {
      Bonds: 'bonds', PreciousMetals: 'preciousMetals', RealEstate: 'realEstate',
      Collectibles: 'collectibles', Vehicles: 'vehicles', PrivateEquity: 'privateEquity',
    };
    for (const [id, key] of Object.entries(expected)) {
      const config = ASSET_CLASSES_CONFIG.find(c => c.id === id);
      expect(config?.i18nKey).toBe(key);
      expect(config?.hex).toMatch(/^var\(--color-accent-[a-z]+\)$/);
    }
    expect(getCanonicalAssetClass('RealEstate')).toBe('RealEstate');
    expect(getCanonicalAssetClass('Immobilier')).toBe('RealEstate');
    expect(getCanonicalAssetClass('Bond')).toBe('Bonds');
    // Other stays the last entry, so the filters list it after the named classes
    expect(ASSET_CLASSES[ASSET_CLASSES.length - 1]).toBe('Other');
  });

  it('declares every accent token the classes use in each theme of index.css', () => {
    const css = readFileSync(resolve(__dirname, '../../../src/index.css'), 'utf8');
    const themes = css.split(/\n(?=:root|\[data-theme=)/).filter(block => /--color-accent-blue/.test(block));
    expect(themes.length).toBeGreaterThanOrEqual(5);
    for (const config of ASSET_CLASSES_CONFIG) {
      const token = config.hex.match(/--color-accent-[a-z]+/)?.[0] as string;
      for (const block of themes) expect(block).toContain(`${token}:`);
    }
  });
});
