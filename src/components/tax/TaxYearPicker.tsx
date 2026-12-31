import React from 'react';
import { useTranslation } from 'react-i18next';
import type { JurisdictionId } from '../../services/tax/jurisdictions';
import { PageSelect } from './PageSelect';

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
    const options = [...years].reverse().map(year => ({ value: year, label: label(year) }));
    return <PageSelect label={t('tax:report.yearPicker')} value={value} options={options} onChange={onChange} className="self-start sm:self-auto" />;
};
