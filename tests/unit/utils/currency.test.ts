/**
 * Tests — utils/currency.ts
 * Covers: SUPPORTED_CURRENCIES, CURRENCY_SYMBOLS, formatCurrency
 */

import { describe, it, expect } from 'vitest';
import {
  formatShortCurrency,
  SUPPORTED_CURRENCIES,
  CURRENCY_SYMBOLS,
  formatCurrency,
  formatCurrencySegments,
  roundCurrency,
} from '../../../src/utils/currency';

// ══════════════════════════════════════════════════════════════════════════════
// SUPPORTED_CURRENCIES
// ══════════════════════════════════════════════════════════════════════════════
describe('SUPPORTED_CURRENCIES', () => {
  it('contains EUR', () => {
    expect(SUPPORTED_CURRENCIES.some(c => c.code === 'EUR')).toBe(true);
  });

  it('contains USD', () => {
    expect(SUPPORTED_CURRENCIES.some(c => c.code === 'USD')).toBe(true);
  });

  it('USD has defaultUsdRate of exactly 1.0', () => {
    const usd = SUPPORTED_CURRENCIES.find(c => c.code === 'USD');
    expect(usd?.defaultUsdRate).toBe(1.0);
  });

  it('all entries have required fields', () => {
    for (const c of SUPPORTED_CURRENCIES) {
      expect(c.code).toBeTruthy();
      expect(c.symbol).toBeTruthy();
      expect(c.label).toBeTruthy();
      expect(typeof c.defaultUsdRate).toBe('number');
      expect(c.defaultUsdRate).toBeGreaterThan(0);
    }
  });

  it('all codes are uppercase', () => {
    for (const c of SUPPORTED_CURRENCIES) {
      expect(c.code).toBe(c.code.toUpperCase());
    }
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// CURRENCY_SYMBOLS
// ══════════════════════════════════════════════════════════════════════════════
describe('CURRENCY_SYMBOLS', () => {
  it('maps EUR to €', () => {
    expect(CURRENCY_SYMBOLS['EUR']).toBe('€');
  });

  it('maps USD to $', () => {
    expect(CURRENCY_SYMBOLS['USD']).toBe('$');
  });

  it('maps GBP to £', () => {
    expect(CURRENCY_SYMBOLS['GBP']).toBe('£');
  });

  it('derived from SUPPORTED_CURRENCIES — same count', () => {
    expect(Object.keys(CURRENCY_SYMBOLS)).toHaveLength(SUPPORTED_CURRENCIES.length);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// formatCurrency
// ══════════════════════════════════════════════════════════════════════════════
describe('formatCurrency', () => {
  it('writes no minus sign before nothing', () => {
    const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
    expect(formatCurrency(-0, 'GBP', 'en-GB')).toBe('£0.00');
    // Less than what is shown: « -0 € » would say there is something
    expect(plain(formatCurrency(-0.3, 'EUR', 'fr-FR', { maximumFractionDigits: 0 }))).toBe('0 €');
    expect(formatCurrencySegments(-0, 'GBP', 'en-GB').map(({ text }) => text).join('')).toBe('£0.00');
    expect(formatCurrency(-0.3, 'GBP', 'en-GB')).toBe('-£0.30');
  });

  it('formats USD in en-US locale', () => {
    const result = formatCurrency(1234.56, 'USD', 'en-US');
    expect(result).toContain('1,234.56');
    expect(result).toContain('$');
  });

  it('formats EUR in fr-FR locale', () => {
    const result = formatCurrency(1234.56, 'EUR', 'fr-FR');
    expect(result).toContain('€');
  });

  it('formats negative values', () => {
    const result = formatCurrency(-500, 'USD', 'en-US');
    expect(result).toContain('500');
    // Should include a negative indicator
    expect(result).toMatch(/-|−|\(.*\)/);
  });

  it('formats zero correctly', () => {
    const result = formatCurrency(0, 'USD', 'en-US');
    expect(result).toContain('0');
  });

  it('formats very large amounts without crashing', () => {
    const result = formatCurrency(1_000_000_000, 'EUR', 'en-US');
    expect(result).toBeTruthy();
    expect(result).toContain('1,000,000,000');
  });

  it('formats very small fractional amounts', () => {
    const result = formatCurrency(0.001, 'USD', 'en-US');
    expect(result).toBeTruthy();
  });

  it('falls back gracefully for unknown currency code', () => {
    // BTC is not a valid Intl currency — should use fallback path
    const result = formatCurrency(0.5, 'BTC', 'en-US');
    expect(result).toBeTruthy();
    expect(result).toContain('BTC');
  });

  it('applies custom Intl options (no decimals)', () => {
    const result = formatCurrency(1234.56, 'USD', 'en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
    expect(result).not.toContain('.56');
    expect(result).toContain('1,235'); // rounded
  });

  it('handles lowercase currency code by normalizing', () => {
    const lower = formatCurrency(100, 'eur', 'en-US');
    const upper = formatCurrency(100, 'EUR', 'en-US');
    expect(lower).toBe(upper);
  });

  it('defaults to USD when no currency specified', () => {
    const result = formatCurrency(100);
    expect(result).toContain('$');
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// roundCurrency
// ══════════════════════════════════════════════════════════════════════════════
describe('formatShortCurrency', () => {
  it('drops the cents of a whole amount only', () => {
    expect(formatShortCurrency(520, 'EUR', 'en')).toBe('€520');
    expect(formatShortCurrency(15.9, 'EUR', 'en')).toBe('€15.90');
    expect(formatShortCurrency(1134, 'EUR', 'fr').replace(/\s/g, ' ')).toBe('1 134 €');
  });
});

describe('roundCurrency', () => {
  it('rounds numbers to 2 decimal places by default', () => {
    expect(roundCurrency(123.456)).toBe(123.46);
    expect(roundCurrency(123.454)).toBe(123.45);
    expect(roundCurrency(100)).toBe(100);
  });

  it('handles custom decimal precision', () => {
    expect(roundCurrency(123.45678, 4)).toBe(123.4568);
    expect(roundCurrency(123.45678, 0)).toBe(123);
    expect(roundCurrency(123.45678, 1)).toBe(123.5);
  });

  it('corrects floating point inaccuracies', () => {
    const sum = 0.1 + 0.2; // 0.30000000000000004
    expect(roundCurrency(sum, 2)).toBe(0.3);
    expect(roundCurrency(1.005, 2)).toBe(1.01);
  });

  it('handles negative numbers', () => {
    expect(roundCurrency(-50.256)).toBe(-50.26);
    expect(roundCurrency(-50.254)).toBe(-50.25);
  });

  it('returns 0 for NaN, Infinity, -Infinity', () => {
    expect(roundCurrency(NaN)).toBe(0);
    expect(roundCurrency(Infinity)).toBe(0);
    expect(roundCurrency(-Infinity)).toBe(0);
  });

  it('returns 0 for 0 and -0', () => {
    expect(roundCurrency(0)).toBe(0);
    expect(roundCurrency(-0)).toBe(0);
  });
});
