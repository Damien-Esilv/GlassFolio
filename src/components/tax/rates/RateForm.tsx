/** Corrects one rate by hand (Epic E59 — TGLA-393): the value, row by row for a scale, and the page it comes from. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '../../Button';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import type { RateValue } from '../../../services/tax/registry/rateCorrections';
import type { FigureParam } from '../../../services/tax/registry/schema';
import { taxRateService } from '../../../services/tax/registry/taxRateService';
import { formatLocalizedDay } from '../../../utils/date';
import { readAmount, TextField } from '../prepare/shared';

/** A field of the form: what it holds as a number, and whether it is typed as a percentage */
interface Row { label: string; percent: boolean; value: number }

const asTyped = ({ percent, value }: Row): string => String(percent ? Number((value * 100).toFixed(4)) : value);
const asRead = ({ percent }: Row, typed: string): number | null => {
    const number = readAmount(typed);
    return typeof number !== 'number' ? null : percent ? Number((number / 100).toFixed(6)) : number;
};

export const RateForm: React.FC<{
    jurisdiction: JurisdictionId;
    taxYear: string;
    path: string;
    param: FigureParam;
    /** Page the new value is read on, when the app already knows it */
    sourceUrl?: string;
    onDone: () => void;
}> = ({ jurisdiction, taxYear, path, param, sourceUrl = '', onDone }) => {
    const { t, i18n } = useTranslation();
    const symbol = getJurisdiction(jurisdiction).currency === 'GBP' ? '£' : '€';
    const amountLabel = t('tax:rates.form.value', { unit: symbol });
    const percentLabel = t('tax:rates.form.value', { unit: '%' });
    const day = (from: string): string => formatLocalizedDay(from, i18n.language);

    /** The rows to fill in, and how they make a value again */
    const [rows, build] = ((): [Row[], (numbers: number[]) => RateValue] => {
        switch (param.kind) {
            case 'rate': return [[{ label: percentLabel, percent: true, value: param.value }], ([value]) => value];
            case 'amount': return [[{ label: amountLabel, percent: false, value: param.value }], ([value]) => value];
            case 'count': return [[{ label: t('tax:rates.form.value', { unit: t(`tax:rates.form.units.${param.unit}`) }), percent: false, value: param.value }], ([value]) => value];
            case 'schedule': return [
                param.value.map(({ from, rate }) => ({ label: t('tax:rates.form.valueFrom', { unit: '%', date: day(from) }), percent: true, value: rate })),
                numbers => param.value.map(({ from }, index) => ({ from, rate: numbers[index] })),
            ];
            case 'amountSchedule': return [
                param.value.map(({ from, amount }) => ({ label: t('tax:rates.form.valueFrom', { unit: symbol, date: day(from) }), percent: false, value: amount })),
                numbers => param.value.map(({ from }, index) => ({ from, amount: numbers[index] })),
            ];
            case 'brackets': {
                const count = param.value.length;
                const unit = param.unit ? t(`tax:rates.form.units.${param.unit}`) : symbol;
                // The first bracket starts at 0: the others have a start, all have a rate
                return [
                    [
                        ...param.value.slice(1).map(({ from }, index) => ({ label: t('tax:rates.form.from', { unit, row: index + 2 }), percent: false, value: from })),
                        ...param.value.map(({ rate }, index) => ({ label: t('tax:rates.form.rate', { row: index + 1 }), percent: true, value: rate })),
                    ],
                    numbers => {
                        const starts = [0, ...numbers.slice(0, count - 1)];
                        return starts.map((from, index) => ({ from, to: starts[index + 1] ?? null, rate: numbers[count - 1 + index] }));
                    },
                ];
            }
        }
    })();

    const [typed, setTyped] = useState<string[]>(() => rows.map(asTyped));
    const [url, setUrl] = useState(sourceUrl);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const numbers = rows.map((row, index) => asRead(row, typed[index]));
        if (numbers.some(number => number === null)) {
            setError('invalid_value');
            return;
        }
        setSaving(true);
        const result = await taxRateService.setRate({ jurisdiction, taxYear, path, value: build(numbers as number[]), sourceUrl: url.trim() });
        setSaving(false);
        if (result.success) onDone();
        else setError(result.error);
    };

    return (
        <form onSubmit={event => { void submit(event); }} noValidate className="space-y-3 rounded-xl border border-subtle p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {rows.map((row, index) => (
                    <TextField key={row.label} label={row.label} type="amount" value={typed[index]} onChange={value => setTyped(current => current.map((item, at) => (at === index ? value : item)))} />
                ))}
            </div>
            <TextField label={t('tax:rates.form.source')} hint={t(`tax:rates.form.sourceHint.${jurisdiction}`)} type="url" value={url} onChange={setUrl} />
            {error && <p role="alert" className="text-xs text-error">{t(`tax:rates.errors.${error}`)}</p>}
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={saving}>{t('common:buttons.save')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={onDone}>{t('common:buttons.cancel')}</Button>
            </div>
        </form>
    );
};
