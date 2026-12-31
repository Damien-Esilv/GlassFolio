/**
 * Utility to format currency values based on currency code and user locale.
 */
import { numberFormat } from './numberFormat';

export interface CurrencyConfig {
  code: string;
  symbol: string;
  label: string;
  defaultUsdRate: number; // Fallback rate relative to 1 USD (e.g. EUR = 0.92 means 1 USD = 0.92 EUR)
}

/**
 * Single source of truth for supported currencies in GlassFolio.
 * To add a new currency, simply add an entry to this array.
 */
export const SUPPORTED_CURRENCIES: CurrencyConfig[] = [
  { code: 'EUR', symbol: '€', label: 'EUR (€)', defaultUsdRate: 0.92 },
  { code: 'USD', symbol: '$', label: 'USD ($)', defaultUsdRate: 1.0 },
  { code: 'GBP', symbol: '£', label: 'GBP (£)', defaultUsdRate: 0.78 },
  { code: 'CHF', symbol: 'CHF', label: 'CHF (CHF)', defaultUsdRate: 0.88 },
  { code: 'CAD', symbol: 'C$', label: 'CAD (C$)', defaultUsdRate: 1.36 },
  { code: 'AUD', symbol: 'A$', label: 'AUD (A$)', defaultUsdRate: 1.52 },
  { code: 'JPY', symbol: '¥', label: 'JPY (¥)', defaultUsdRate: 155.0 },
  { code: 'CNY', symbol: '¥', label: 'CNY (¥)', defaultUsdRate: 7.23 },
  { code: 'HKD', symbol: 'HK$', label: 'HKD (HK$)', defaultUsdRate: 7.81 },
  { code: 'SGD', symbol: 'S$', label: 'SGD (S$)', defaultUsdRate: 1.35 },
];

/** Mapping of currencies to their symbols derived from SUPPORTED_CURRENCIES */
export const CURRENCY_SYMBOLS: Record<string, string> = SUPPORTED_CURRENCIES.reduce(
  (acc, curr) => {
    acc[curr.code] = curr.symbol;
    return acc;
  },
  {} as Record<string, string>
);

/**
 * Standard rounding helper for monetary calculations to avoid floating point inaccuracies.
 */
export function roundCurrency(value: number, decimals: number = 2): number {
  if (isNaN(value) || !isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** One run of a formatted amount; `minor` runs (currency sign, decimal separator, decimals) print muted. */
export interface StatementSegment {
  text: string;
  minor: boolean;
}

/** Nothing owed, or less than the smallest unit shown, has no minus sign: « -0 € » would say there is something. */
const amountFormat = (locale: string, currency: string, options: Intl.NumberFormatOptions): Intl.NumberFormat =>
  numberFormat(locale, { style: 'currency', currency, signDisplay: 'negative', ...options });

const MINOR_PARTS = new Set<Intl.NumberFormatPartTypes>(['currency', 'decimal', 'fraction']);

/**
 * The same text as {@link formatCurrency}, cut into runs so an amount can print like a bank statement
 * (TGLA-339): whole units in full ink, currency sign and decimals muted. The space that only joins the
 * sign to the figure follows the sign. A currency Intl does not know comes back as one full-ink run.
 */
export function formatCurrencySegments(
  value: number,
  currency: string = 'USD',
  locale: string = 'en-US',
  options: Intl.NumberFormatOptions = {}
): StatementSegment[] {
  let parts: Intl.NumberFormatPart[];
  try {
    parts = amountFormat(locale, currency.toUpperCase(), options).formatToParts(value);
  } catch {
    return [{ text: formatCurrency(value, currency, locale, options), minor: false }];
  }
  const segments: StatementSegment[] = [];
  parts.forEach((part, index) => {
    const nextToCurrency = parts[index - 1]?.type === 'currency' || parts[index + 1]?.type === 'currency';
    const minor = MINOR_PARTS.has(part.type) || (part.type === 'literal' && nextToCurrency);
    const last = segments[segments.length - 1];
    if (last && last.minor === minor) last.text += part.value;
    else segments.push({ text: part.value, minor });
  });
  return segments;
}

/**
 * Format a number as currency
 * @param value The numeric value to format
 * @param currency Code such as USD, EUR, etc.
 * @param locale Locale code such as 'en-US' or 'fr-FR'
 * @param options Intl.NumberFormatOptions override
 */
export function formatCurrency(
  value: number,
  currency: string = 'USD',
  locale: string = 'en-US',
  options: Intl.NumberFormatOptions = {}
): string {
  const upperCurrency = currency.toUpperCase();
  
  // For known ISO currencies, use standard Intl.NumberFormat
  try {
    return amountFormat(locale, upperCurrency, options).format(value);
  } catch {
    // Fallback if Intl doesn't support the code (e.g. some crypto symbols or custom currencies)
    const symbol = CURRENCY_SYMBOLS[upperCurrency] || upperCurrency;
    const formattedNum = value.toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      ...options,
    });
    return locale === 'fr-FR' 
      ? `${formattedNum} ${symbol}` 
      : `${symbol}${formattedNum}`;
  }
}

/** An amount inside a sentence: the cents are written only when there are some. */
export const formatShortCurrency = (value: number, currency: string, locale: string): string =>
  formatCurrency(value, currency, locale, { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
