import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import type { JurisdictionId } from '../../services/tax/jurisdictions';

interface TaxYearPickerProps {
    jurisdiction: JurisdictionId;
    years: readonly string[];
    value: string;
    onChange: (year: string) => void;
}

/**
 * The tax year, labelled the way each country names it (Epic E55): "Revenus 2025 (déclaration 2026)" in France,
 * "2025–26 (return due 31 January 2027)" in the United Kingdom.
 */
export const TaxYearPicker: React.FC<TaxYearPickerProps> = ({ jurisdiction, years, value, onChange }) => {
    const { t } = useTranslation();
    const label = (year: string): string => {
        const start = Number(year.slice(0, 4));
        return t(`tax:report.yearLabel.${jurisdiction}`, { year, next: String(start + 1), after: String(start + 2) });
    };
    return (
        <div className="relative max-w-full self-start sm:self-auto">
            <select
                value={value}
                aria-label={t('tax:report.yearPicker')}
                onChange={event => onChange(event.target.value)}
                className="appearance-none max-w-full text-ellipsis bg-subtle text-primary border border-subtle rounded-lg px-4 py-2 pr-10 text-sm font-medium focus:ring-primary focus:border-primary cursor-pointer"
            >
                {[...years].reverse().map(year => <option key={year} value={year}>{label(year)}</option>)}
            </select>
            <ChevronDown size={16} aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary pointer-events-none" />
        </div>
    );
};
