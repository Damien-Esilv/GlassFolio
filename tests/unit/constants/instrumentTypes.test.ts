/**
 * The registry of instrument types: every type has a class, a label in both languages and the texts of its form, so
 * adding a type is one entry plus its translations.
 */
import { describe, it, expect } from 'vitest';
import {
  INSTRUMENT_TYPES, MANUAL_ASSET_TYPES, instrumentTypeConfig, instrumentTypeLabelKey, manualEntryConfig, type InstrumentType,
} from '../../../src/constants/instrumentTypes';
import { ASSET_CLASSES_CONFIG } from '../../../src/constants/assetClasses';
import { instrumentTypeToPositionType } from '../../../src/services/portfolio/assetTypeMapping';
import { availableValuationModes, defaultValuationMode } from '../../../src/services/portfolio/valuationMode';
import { DEFAULT_PERFORMER_CLASSES } from '../../../src/services/portfolio/performerClasses';
import { liquidityOf } from '../../../src/services/portfolio/wealthBreakdown';
import commonEN from '../../../locales/en/common.json';
import en from '../../../locales/en/portfolio.json';
import commonFR from '../../../locales/fr/common.json';
import fr from '../../../locales/fr/portfolio.json';

const LOCALES: Array<[string, unknown]> = [['en', en], ['fr', fr]];
const CLASS_NAMES: Record<string, unknown> = { en: commonEN, fr: commonFR };

/** Reads "a.b.c" in a translation file. */
const read = (source: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined), source);

const expectText = (source: unknown, path: string, language: string): void => {
  const text = read(source, path);
  expect(typeof text === 'string' && text.trim().length > 0, `${language}: ${path}`).toBe(true);
};

describe('instrument type registry', () => {
  it('lists each type once', () => {
    expect(new Set(INSTRUMENT_TYPES).size).toBe(INSTRUMENT_TYPES.length);
  });

  it.each([...INSTRUMENT_TYPES])('%s has its own asset class, not a fallback', type => {
    const positionType = instrumentTypeToPositionType(type);
    expect(positionType).toBe(instrumentTypeConfig(type)?.positionType);
    expect(ASSET_CLASSES_CONFIG.filter(config => config.matchingTypes.includes(positionType))).toHaveLength(1);
  });

  it.each([...INSTRUMENT_TYPES])('%s and its class are named in English and French', type => {
    const positionType = instrumentTypeToPositionType(type);
    const assetClass = ASSET_CLASSES_CONFIG.find(config => config.matchingTypes.includes(positionType));
    for (const [language, source] of LOCALES) {
      expectText(source, instrumentTypeLabelKey(type).replace('portfolio:', ''), language);
      expectText(CLASS_NAMES[language], `assetClasses.${assetClass?.i18nKey}`, language);
    }
  });

  it.each([...INSTRUMENT_TYPES])('%s can be valued with its default mode', type => {
    expect(availableValuationModes(type)).toContain(defaultValuationMode(type));
  });

  it.each([...MANUAL_ASSET_TYPES])('%s has the texts of "Add an asset" in both languages', type => {
    const { quantityKey, priceKey, valueHintKey } = manualEntryConfig(type);
    for (const [language, source] of LOCALES) {
      for (const key of [quantityKey, priceKey, valueHintKey]) expectText(source, `positions.addAsset.${key}`, language);
    }
  });

  it('gives each manual type its own symbol prefix', () => {
    const prefixes = MANUAL_ASSET_TYPES.map(type => manualEntryConfig(type).symbolPrefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it('refuses the form of a type traded on a market', () => {
    expect(() => manualEntryConfig('stock' as (typeof MANUAL_ASSET_TYPES)[number])).toThrow();
  });

  it('counts legacy rows and stored types it does not know as equities', () => {
    expect(instrumentTypeToPositionType(undefined)).toBe('Equity');
    expect(instrumentTypeToPositionType('warrant' as InstrumentType)).toBe('Equity');
  });
});

describe('class facts read from the class list', () => {
  it('ranks by default every class but cash and the illiquid ones', () => {
    expect(DEFAULT_PERFORMER_CLASSES).toEqual(['Equities', 'ETFs', 'Crypto', 'Bonds', 'PreciousMetals', 'Other']);
  });

  it.each([
    ['RealEstate', 'illiquid'], ['Vehicle', 'illiquid'], ['Collectible', 'illiquid'], ['PrivateEquity', 'illiquid'],
    ['PreciousMetal', 'semi_liquid'], ['Other', 'semi_liquid'],
  ] as const)('%s valued by hand is %s', (type, expected) => {
    expect(liquidityOf({ type, valuationMode: 'manual' })).toBe(expected);
  });
});
