/** Inputs and result rows shared by the letting simulators (Epic E55 — TGLA-364). */
import React from 'react';

export const FIELD_CLASS = 'bg-subtle border border-subtle text-primary text-sm rounded-lg p-2 focus:ring-primary focus:border-primary';

/** An empty field (value undefined) shows the placeholder, e.g. the usual period applied when none is given */
export const AmountField: React.FC<{ label: string; value: number | undefined; onChange: (value: number) => void; step?: number; placeholder?: string }> = ({ label, value, onChange, step = 100, placeholder }) => (
    <label className="flex flex-col gap-1 text-xs text-secondary">
        {label}
        <input
            type="number"
            inputMode="decimal"
            min={0}
            step={step}
            value={value ?? ''}
            placeholder={placeholder}
            onChange={event => onChange(Math.max(0, Number(event.target.value) || 0))}
            className={`${FIELD_CLASS} tabular-nums`}
        />
    </label>
);

export const ResultRow: React.FC<{ label: string; value: string; strong?: boolean }> = ({ label, value, strong }) => (
    <div className="flex items-center justify-between gap-3">
        <dt className="text-secondary">{label}</dt>
        <dd className={`tabular-nums ${strong ? 'font-semibold text-primary' : 'text-primary'}`}>{value}</dd>
    </div>
);
