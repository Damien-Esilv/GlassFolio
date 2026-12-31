/**
 * Tests — utils/date.ts
 * Covers: formatDate, formatChartDate, getRolling12MonthsLabels
 */

import { describe, it, expect } from 'vitest';
import { compareIsoDates, formatDate, formatLocalizedDate, formatLocalizedDay, formatChartDate, getRolling12MonthsLabels, getISOWeekNumber, getStartOfCurrentWeek } from '../../../src/utils/date';

// ══════════════════════════════════════════════════════════════════════════════
// formatDate
// ══════════════════════════════════════════════════════════════════════════════
describe('formatDate', () => {
  const iso = '2024-06-15T00:00:00Z';

  it('formats in DD/MM/YYYY (default pattern)', () => {
    expect(formatDate(iso, 'DD/MM/YYYY')).toBe('15/06/2024');
  });

  it('formats in MM/DD/YYYY', () => {
    expect(formatDate(iso, 'MM/DD/YYYY')).toBe('06/15/2024');
  });

  it('formats in YYYY-MM-DD', () => {
    expect(formatDate(iso, 'YYYY-MM-DD')).toBe('2024-06-15');
  });

  it('uses DD/MM/YYYY as default when no pattern provided', () => {
    expect(formatDate(iso)).toBe('15/06/2024');
  });

  it('accepts a Date object', () => {
    const d = new Date('2024-06-15T00:00:00Z');
    expect(formatDate(d, 'YYYY-MM-DD')).toBe('2024-06-15');
  });

  it('accepts a numeric timestamp', () => {
    const ts = new Date('2024-06-15T00:00:00Z').getTime();
    const result = formatDate(ts, 'YYYY-MM-DD');
    expect(result).toBe('2024-06-15');
  });

  it('returns empty string for invalid date', () => {
    expect(formatDate('not-a-date', 'DD/MM/YYYY')).toBe('');
  });

  it('pads single-digit day and month with zeros', () => {
    expect(formatDate('2024-01-05T00:00:00Z', 'DD/MM/YYYY')).toBe('05/01/2024');
  });

  it('handles year-boundary dates correctly', () => {
    expect(formatDate('2023-12-31T00:00:00Z', 'YYYY-MM-DD')).toBe('2023-12-31');
    expect(formatDate('2024-01-01T00:00:00Z', 'YYYY-MM-DD')).toBe('2024-01-01');
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// formatChartDate
// ══════════════════════════════════════════════════════════════════════════════
describe('formatChartDate', () => {
  const d = new Date('2024-08-23T00:00:00Z');

  it('returns empty string for invalid date', () => {
    expect(formatChartDate(new Date('invalid'), 'day')).toBe('');
  });

  it('formats hour labels', () => {
    const result = formatChartDate(new Date('2024-08-23T14:30:00Z'), 'hour', 'DD/MM/YYYY', 'en-US');
    expect(result).toMatch(/\d{2}:\d{2}/);
  });

  it('formats month labels with 4-digit year', () => {
    const result = formatChartDate(d, 'month', 'DD/MM/YYYY', 'en-US');
    expect(result).toContain('2024');
  });

  it('formats day in European order (DD/MM/YYYY → Day Month)', () => {
    const result = formatChartDate(d, 'day', 'DD/MM/YYYY', 'en-US');
    // Should be "23 Aug" style
    expect(result).toContain('23');
  });

  it('formats day in US order (MM/DD/YYYY → Month Day)', () => {
    const result = formatChartDate(d, 'day', 'MM/DD/YYYY', 'en-US');
    // Should be "Aug 23" style
    expect(result).toContain('23');
  });

  it('formats day in ISO order (YYYY-MM-DD → MM-DD)', () => {
    const result = formatChartDate(d, 'day', 'YYYY-MM-DD', 'en-US');
    expect(result).toMatch(/\d{2}-\d{2}/);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// getRolling12MonthsLabels
// ══════════════════════════════════════════════════════════════════════════════
describe('getRolling12MonthsLabels', () => {
  it('returns exactly 12 labels', () => {
    const labels = getRolling12MonthsLabels(new Date('2024-06-01'), 'en-US');
    expect(labels).toHaveLength(12);
  });

  it('last label corresponds to the reference month', () => {
    const now = new Date('2024-06-01');
    const labels = getRolling12MonthsLabels(now, 'en-US');
    // Last label should be June 2024
    expect(labels[11]).toContain('2024');
    expect(labels[11].toLowerCase()).toContain('jun');
  });

  it('first label is 11 months before the reference month', () => {
    const now = new Date('2024-06-01');
    const labels = getRolling12MonthsLabels(now, 'en-US');
    // 11 months before June 2024 = July 2023
    expect(labels[0]).toContain('2023');
  });

  it('labels are unique (no duplicates)', () => {
    const labels = getRolling12MonthsLabels(new Date('2024-06-01'), 'en-US');
    const unique = new Set(labels);
    expect(unique.size).toBe(12);
  });

  it('respects locale (fr-FR returns French month names)', () => {
    const labels = getRolling12MonthsLabels(new Date('2024-06-01'), 'fr-FR');
    // June in French is 'juin'
    expect(labels[11].toLowerCase()).toContain('juin');
  });

  it('uses current date by default without crashing', () => {
    const labels = getRolling12MonthsLabels();
    expect(labels).toHaveLength(12);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// getISOWeekNumber & getStartOfCurrentWeek
// ══════════════════════════════════════════════════════════════════════════════
describe('getISOWeekNumber', () => {
  it('calculates correct ISO week for given dates', () => {
    // 2026-10-25 is a Sunday in week 43
    expect(getISOWeekNumber(new Date(2026, 9, 25))).toBe(43);
    // 2026-01-01 is a Thursday in week 1
    expect(getISOWeekNumber(new Date(2026, 0, 1))).toBe(1);
    // 2024-06-15 is in week 24
    expect(getISOWeekNumber(new Date(2024, 5, 15))).toBe(24);
  });

  it('defaults to current date without error', () => {
    const week = getISOWeekNumber();
    expect(week).toBeGreaterThanOrEqual(1);
    expect(week).toBeLessThanOrEqual(53);
  });
});

describe('getStartOfCurrentWeek', () => {
  it('returns Monday of the given week', () => {
    // Sunday 2026-10-25 -> Monday 2026-10-19
    const monday = getStartOfCurrentWeek(new Date(2026, 9, 25));
    expect(monday.getDay()).toBe(1); // Monday
    expect(monday.getDate()).toBe(19);
    expect(monday.getHours()).toBe(0);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// formatLocalizedDate
// ══════════════════════════════════════════════════════════════════════════════
describe('formatLocalizedDate', () => {
  const morning = '2026-12-02T09:05:00';

  it('writes the day in words, in the given language', () => {
    expect(formatLocalizedDate(morning, 'fr-FR')).toBe('2 déc. 2026');
    expect(formatLocalizedDate(morning, 'en-GB')).toBe('2 Dec 2026');
  });

  it('adds the time, as the language writes it or on two digits', () => {
    const plain = (text: string): string => text.replace(/\s/g, ' ');
    expect(plain(formatLocalizedDate(morning, 'en', { time: 'short' }))).toBe('Dec 2, 2026, 9:05 AM');
    expect(plain(formatLocalizedDate(morning, 'en', { time: 'padded' }))).toBe('Dec 2, 2026, 09:05 AM');
  });

  it('shows the fallback without a readable date', () => {
    expect(formatLocalizedDate(null, 'fr', { fallback: '—' })).toBe('—');
    expect(formatLocalizedDate('not a date', 'fr', { fallback: '—' })).toBe('—');
    expect(formatLocalizedDate(undefined, 'fr')).toBe('');
  });
});

describe('formatLocalizedDay', () => {
  it('writes a day in words, in the given language', () => {
    expect(formatLocalizedDay('2026-04-06', 'fr')).toBe('6 avr. 2026');
    expect(formatLocalizedDay('2026-04-06', 'en')).toBe('Apr 6, 2026');
    expect(formatLocalizedDay('2026-04-06', 'fr', 'long')).toBe('6 avril 2026');
  });

  it('writes the first of the month as French does', () => {
    expect(formatLocalizedDay('2027-01-01', 'fr', 'long')).toBe('1er janvier 2027');
    expect(formatLocalizedDay('2027-01-01', 'fr-FR')).toBe('1er janv. 2027');
    expect(formatLocalizedDay('2027-01-11', 'fr', 'long')).toBe('11 janvier 2027');
    expect(formatLocalizedDay('2027-01-01', 'en', 'long')).toBe('January 1, 2027');
  });

  it('names the same day in every time zone', () => {
    const zone = process.env.TZ;
    try {
      for (const other of ['America/Los_Angeles', 'Europe/Paris', 'Pacific/Auckland']) {
        process.env.TZ = other;
        expect(formatLocalizedDay('2026-04-06', 'en'), other).toBe('Apr 6, 2026');
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

describe('compareIsoDates', () => {
  it('puts days, moments and fractions of a second in the same order as a comparison of text', () => {
    const dates = ['2026-03-10T10:00:00.000Z', '2025-12-31', '2026-03-10', '2026-03-10T10:00:00Z', '2026-03-10T09:59:59.999Z', '2026-03-10'];
    expect([...dates].sort(compareIsoDates)).toEqual([...dates].sort((a, b) => a.localeCompare(b)));
    expect(compareIsoDates('2026-03-10', '2026-03-10')).toBe(0);
  });
});
