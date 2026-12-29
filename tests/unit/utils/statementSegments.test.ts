import { describe, expect, it } from 'vitest';
import { formatCurrency, formatCurrencySegments } from '../../../src/utils/currency';

describe('formatCurrencySegments (statement amounts, TGLA-339)', () => {
  it('mutes the currency sign and the decimals in English', () => {
    const segments = formatCurrencySegments(1234.56, 'USD', 'en-US');
    expect(segments.map((s) => s.text).join('')).toBe(formatCurrency(1234.56, 'USD', 'en-US'));
    expect(segments).toEqual([
      { text: '$', minor: true },
      { text: '1,234', minor: false },
      { text: '.56', minor: true },
    ]);
  });

  it('mutes the decimals, the joining space and the euro sign in French', () => {
    const segments = formatCurrencySegments(1234.56, 'EUR', 'fr-FR');
    expect(segments.map((s) => s.text).join('')).toBe(formatCurrency(1234.56, 'EUR', 'fr-FR'));
    expect(segments[0]).toEqual({ text: '1 234', minor: false });
    expect(segments[1].minor).toBe(true);
    expect(segments[1].text.startsWith(',56')).toBe(true);
    expect(segments).toHaveLength(2);
  });

  it('keeps the minus sign with the whole units', () => {
    const segments = formatCurrencySegments(-5, 'EUR', 'en-US', { maximumFractionDigits: 0 });
    const major = segments.filter((s) => !s.minor).map((s) => s.text).join('');
    expect(major).toContain('-');
    expect(major).toContain('5');
    expect(segments.map((s) => s.text).join('')).toBe(formatCurrency(-5, 'EUR', 'en-US', { maximumFractionDigits: 0 }));
  });

  it('returns one full-ink run for a currency Intl does not know', () => {
    const segments = formatCurrencySegments(10, 'NOT-A-CODE', 'en-US');
    expect(segments).toHaveLength(1);
    expect(segments[0].minor).toBe(false);
  });
});
