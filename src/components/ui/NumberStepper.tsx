/**
 * A number to type directly, with − and + buttons and its unit (€, %, years) on the right: one look for every
 * setting of a simulator, instead of mixing text fields and sliders. What is typed stays as typed while it is
 * being written ("3," or an empty field); the value is kept in range when the field loses focus.
 */
import React, { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import { InfoTip } from './InfoTip';

interface Props {
    label: string;
    value: number;
    onChange: (value: number) => void;
    step?: number;
    min?: number;
    max?: number;
    /** Unit shown on the right of the number: "€", "%", "years"… */
    suffix?: string;
    /** Explanation behind an "i" next to the label */
    info?: string;
    /** Decimals kept when stepping (0 for whole numbers) */
    decimals?: number;
    testId?: string;
}

const parse = (raw: string): number | null => {
    const cleaned = raw.replace(/\s/g, '').replace(',', '.');
    if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
    const value = Number(cleaned);
    return Number.isFinite(value) ? value : null;
};

export const NumberStepper: React.FC<Props> = ({
    label, value, onChange, step = 1, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY,
    suffix, info, decimals = 2, testId,
}) => {
    const { t } = useTranslation('common');
    const id = useId();
    const [text, setText] = useState(String(value));
    const [editing, setEditing] = useState(false);

    // Follow outside changes (a reset, "use my portfolio") while the field is not being typed in
    useEffect(() => {
        if (!editing) setText(String(value));
    }, [value, editing]);

    const clamp = (next: number): number => {
        const factor = Math.pow(10, decimals);
        return Math.min(max, Math.max(min, Math.round(next * factor) / factor));
    };
    const bump = (direction: 1 | -1): void => {
        const next = clamp(value + direction * step);
        setText(String(next));
        onChange(next);
    };

    return (
        <div className="space-y-1.5" data-testid={testId}>
            <div className="flex flex-wrap items-center gap-1">
                <label htmlFor={id} className="text-xs font-semibold text-secondary">{label}</label>
                {info && <InfoTip label={t('stepper.about', { label })}>{info}</InfoTip>}
            </div>
            <div className="flex items-center rounded-lg bg-subtle border border-subtle focus-within:ring-2 focus-within:ring-primary focus-within:border-primary">
                <input
                    id={id}
                    inputMode="decimal"
                    value={text}
                    onFocus={() => setEditing(true)}
                    onChange={event => {
                        setText(event.target.value);
                        const parsed = parse(event.target.value);
                        if (parsed !== null) onChange(Math.min(max, Math.max(min, parsed)));
                    }}
                    onBlur={() => {
                        setEditing(false);
                        const parsed = parse(text);
                        const next = clamp(parsed ?? value);
                        setText(String(next));
                        if (next !== value) onChange(next);
                    }}
                    onKeyDown={event => {
                        if (event.key === 'ArrowUp') { event.preventDefault(); bump(1); }
                        if (event.key === 'ArrowDown') { event.preventDefault(); bump(-1); }
                    }}
                    className="min-w-0 flex-1 bg-transparent px-3 py-2 text-base font-semibold tabular-nums text-primary focus:outline-hidden"
                />
                {suffix && <span className="pr-2 text-sm text-tertiary whitespace-nowrap">{suffix}</span>}
                <div className="flex items-center gap-0.5 pr-1">
                    <button
                        type="button"
                        aria-label={t('stepper.decrease', { label })}
                        disabled={value <= min}
                        onClick={() => bump(-1)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-secondary hover:bg-card hover:text-primary disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                        <Minus size={14} />
                    </button>
                    <button
                        type="button"
                        aria-label={t('stepper.increase', { label })}
                        disabled={value >= max}
                        onClick={() => bump(1)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-secondary hover:bg-card hover:text-primary disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                        <Plus size={14} />
                    </button>
                </div>
            </div>
        </div>
    );
};

export default NumberStepper;
