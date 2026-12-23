/**
 * Tax years (Epic E55 — TGLA-352): a calendar year in France ('2025'), 6 April – 5 April in the United Kingdom
 * ('2025-26' runs from 2025-04-06 to 2026-04-05). Dates are ISO strings (YYYY-MM-DD, or a full ISO timestamp whose
 * date part is used); nothing here depends on the time zone.
 */
import { expectedPeriod, type RegistryCountry } from '../registry/schema';

export interface TaxYearWindow {
    label: string;
    /** First day, inclusive */
    start: string;
    /** Last day, inclusive */
    end: string;
}

const datePart = (dateIso: string): string => dateIso.slice(0, 10);

export function ukTaxYearLabel(startYear: number): string {
    return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** The tax year a day belongs to. */
export function taxYearContaining(country: RegistryCountry, dateIso: string): string {
    const day = datePart(dateIso);
    const year = Number(day.slice(0, 4));
    if (country === 'FR') return String(year);
    return day >= `${year}-04-06` ? ukTaxYearLabel(year) : ukTaxYearLabel(year - 1);
}

/** Start and end of a tax year, or null for a malformed label. */
export function taxYearWindow(country: RegistryCountry, label: string): TaxYearWindow | null {
    const period = expectedPeriod(country, label);
    return period ? { label, ...period } : null;
}

export function isInTaxYear(window: TaxYearWindow, dateIso: string): boolean {
    const day = datePart(dateIso);
    return day >= window.start && day <= window.end;
}

/** The tax year before this one ('2025' → '2024', '2025-26' → '2024-25'). */
export function previousTaxYear(country: RegistryCountry, label: string): string {
    const startYear = Number(label.slice(0, 4)) - 1;
    return country === 'FR' ? String(startYear) : ukTaxYearLabel(startYear);
}

/** Every tax year from `first` to the one containing `todayIso`, oldest first (at least `first`). */
export function taxYearsUntil(country: RegistryCountry, first: string, todayIso: string): string[] {
    const last = taxYearContaining(country, todayIso);
    const firstYear = Number(first.slice(0, 4));
    const lastYear = Math.max(firstYear, Number(last.slice(0, 4)));
    const years: string[] = [];
    for (let year = firstYear; year <= lastYear; year += 1) years.push(country === 'FR' ? String(year) : ukTaxYearLabel(year));
    return years;
}
