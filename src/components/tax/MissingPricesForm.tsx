/**
 * Prices no source quotes, typed by hand (Epic E55 — TGLA-358): one field per cryptoasset and disposal day the report
 * could not price. Each price is kept in the vault and only answers where no market price does; the report is then
 * computed again.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '../Button';
import { taxReportService } from '../../services/tax/taxReportService';
import { formatLocalizedDay } from '../../utils/date';
import { FIELD_CLASS } from './rental/fields';

const toNumber = (value: string): number => Number(value.replace(/[\s\u00A0\u202F]/g, '').replace(',', '.'));

export const MissingPricesForm: React.FC<{ prices: ReadonlyArray<{ symbol: string; day: string }>; currency: string; onSaved: () => void }> = ({ prices, currency, onSaved }) => {
    const { t, i18n } = useTranslation();
    const [values, setValues] = useState<Record<string, string>>({});
    const [invalid, setInvalid] = useState(false);
    const [failed, setFailed] = useState(false);
    const formatDay = (day: string): string => formatLocalizedDay(day, i18n.language);
    const keyOf = (item: { symbol: string; day: string }): string => `${item.symbol}:${item.day}`;
    const filled = prices.filter(item => (values[keyOf(item)] ?? '').trim() !== '');

    const submit = (event: React.FormEvent): void => {
        event.preventDefault();
        const entries = filled.map(item => ({ ...item, currency, price: toNumber(values[keyOf(item)]) }));
        if (entries.some(entry => !Number.isFinite(entry.price) || entry.price <= 0)) {
            setInvalid(true);
            return;
        }
        setInvalid(false);
        try {
            taxReportService.setManualPrices(entries);
        } catch {
            setFailed(true);
            return;
        }
        setFailed(false);
        setValues({});
        onSaved();
    };

    return (
        <form onSubmit={submit} className="mt-3 space-y-3 rounded-lg border border-subtle bg-card p-3" noValidate>
            <div>
                <p className="text-sm font-semibold text-primary">{t('tax:report.missingPrices.title')}</p>
                <p className="text-xs text-secondary mt-0.5">{t('tax:report.missingPrices.hint', { currency })}</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 max-h-72 overflow-y-auto">
                {prices.map(item => {
                    const key = keyOf(item);
                    const inputId = `missing-price-${key}`;
                    return (
                        <li key={key}>
                            <label htmlFor={inputId} className="block text-xs text-secondary mb-1">
                                {t('tax:report.missingPrices.label', { symbol: item.symbol, day: formatDay(item.day) })}
                            </label>
                            <div className="flex items-center gap-2">
                                <input id={inputId} type="text" inputMode="decimal" autoComplete="off" value={values[key] ?? ''}
                                    onChange={event => { setInvalid(false); setValues(current => ({ ...current, [key]: event.target.value })); }}
                                    className={`${FIELD_CLASS} tabular-nums`} />
                                <span className="text-xs text-tertiary shrink-0">{currency}</span>
                            </div>
                        </li>
                    );
                })}
            </ul>
            {(invalid || failed) && (
                <p role="alert" className="text-xs text-negative">{t(invalid ? 'tax:report.missingPrices.invalid' : 'tax:report.missingPrices.failed')}</p>
            )}
            <Button type="submit" size="sm" variant="secondary" disabled={filled.length === 0}>
                {t('tax:report.missingPrices.save')}
            </Button>
        </form>
    );
};
