/**
 * The stones of a piece of jewellery, or a loose stone (TGLA-294): kind, number, carats, colour, clarity,
 * certificate, and (on jewellery) the estimated value of each line, dated the day it is typed.
 */
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { Gemstone, GemstoneType } from '../../types';
import { GEMSTONE_TYPES, GEM_LABS, MAX_STONE_LINES } from '../../services/portfolio/gemstones';
import { localDay } from '../../services/portfolio/valuationHistory';

interface GemstonesEditorProps {
    stones: Gemstone[];
    onChange: (stones: Gemstone[]) => void;
    fieldClass: string;
    labelClass: string;
    /** Jewellery: each line has its own value. A loose stone takes the asset's value instead */
    withValue: boolean;
    /** A loose stone: a single line, always shown */
    single?: boolean;
    currency: string;
}

const numberText = (value: number | undefined): string => (value === undefined ? '' : String(value));
const parseNumber = (text: string): number | undefined => {
    const value = parseFloat(text.replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
};

const NEW_STONE: Gemstone = { type: 'diamond', count: 1 };

export const GemstonesEditor: React.FC<GemstonesEditorProps> = ({ stones, onChange, fieldClass, labelClass, withValue, single = false, currency }) => {
    const { t } = useTranslation('portfolio');
    const id = useId();
    const lines = single && stones.length === 0 ? [NEW_STONE] : stones;

    const update = (index: number, patch: Partial<Gemstone>): void =>
        onChange(lines.map((stone, i) => (i === index ? { ...stone, ...patch } : stone)));
    const remove = (index: number): void => onChange(lines.filter((_, i) => i !== index));

    const input = (index: number, key: keyof Gemstone, label: string, value: string, onValue: (text: string) => void, numeric = false): React.ReactElement => (
        <div>
            <label htmlFor={`${id}-${index}-${key}`} className={labelClass}>{label}</label>
            <input
                id={`${id}-${index}-${key}`}
                type={numeric ? 'number' : 'text'}
                inputMode={numeric ? 'decimal' : undefined}
                min={numeric ? 0 : undefined}
                step={numeric ? 'any' : undefined}
                maxLength={numeric ? undefined : 40}
                list={key === 'lab' ? `${id}-labs` : undefined}
                value={value}
                onChange={event => onValue(event.target.value)}
                className={`${fieldClass}${numeric ? ' font-mono' : ''}`}
            />
        </div>
    );

    return (
        <fieldset className="space-y-3">
            <legend className={labelClass}>{t(single ? 'gemstones.legendSingle' : 'gemstones.legend')}</legend>
            <datalist id={`${id}-labs`}>
                {GEM_LABS.map(lab => <option key={lab} value={lab} />)}
            </datalist>
            {lines.map((stone, index) => (
                <div key={index} className="space-y-2 rounded-lg border border-subtle p-3">
                    <div className="grid grid-cols-3 gap-2 items-end">
                        <div className={stone.type === 'other' ? '' : 'col-span-2'}>
                            <label htmlFor={`${id}-${index}-type`} className={labelClass}>{t('gemstones.type')}</label>
                            <select id={`${id}-${index}-type`} value={stone.type} onChange={event => update(index, { type: event.target.value as GemstoneType })} className={fieldClass}>
                                {GEMSTONE_TYPES.map(type => <option key={type} value={type}>{t(`gemstones.types.${type}`)}</option>)}
                            </select>
                        </div>
                        {stone.type === 'other' && input(index, 'name', t('gemstones.name'), stone.name ?? '', name => update(index, { name }))}
                        {input(index, 'count', t('gemstones.count'), String(stone.count), text => update(index, { count: Math.max(0, Math.round(parseNumber(text) ?? 0)) }), true)}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        {input(index, 'caratWeight', t('gemstones.carats'), numberText(stone.caratWeight), text => update(index, { caratWeight: parseNumber(text) }), true)}
                        {input(index, 'color', t('gemstones.color'), stone.color ?? '', color => update(index, { color }))}
                        {input(index, 'clarity', t('gemstones.clarity'), stone.clarity ?? '', clarity => update(index, { clarity }))}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        {input(index, 'lab', t('gemstones.lab'), stone.lab ?? '', lab => update(index, { lab }))}
                        {input(index, 'certificateNumber', t('gemstones.certificate'), stone.certificateNumber ?? '', certificateNumber => update(index, { certificateNumber }))}
                    </div>
                    {(withValue || !single) && (
                        <div className="flex items-end gap-2">
                            {withValue && (
                                <div className="flex-1">
                                    {/* A value typed today is dated today: the reminder of TGLA-282 starts from it */}
                                    {input(index, 'value', t('gemstones.value', { currency }), numberText(stone.value), text => {
                                        const value = parseNumber(text);
                                        update(index, { value, valuedAt: value === undefined ? undefined : localDay() });
                                    }, true)}
                                </div>
                            )}
                            {!single && (
                                <button type="button" onClick={() => remove(index)} className="p-2.5 rounded-lg hover:bg-subtle text-secondary" aria-label={t('gemstones.remove')}>
                                    <Trash2 size={16} />
                                </button>
                            )}
                        </div>
                    )}
                    {withValue && stone.value === undefined && <p className="text-[11px] text-tertiary">{t('gemstones.noValueHint')}</p>}
                </div>
            ))}
            {!single && lines.length < MAX_STONE_LINES && (
                <button type="button" onClick={() => onChange([...lines, NEW_STONE])} className="flex items-center gap-1.5 text-xs font-medium text-brand hover:underline">
                    <Plus size={14} />
                    {t('gemstones.add')}
                </button>
            )}
        </fieldset>
    );
};
