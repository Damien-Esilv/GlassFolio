/** Pieces shared by the steps of « Prepare my return » (Epic E58 — TGLA-384). */
import React, { useId } from 'react';
import { AlertTriangle, ExternalLink, Info } from 'lucide-react';
import type { PreparedDeclaration } from '../../../services/tax/declaration/declarationService';
import type { DeclarationStep } from '../../../services/tax/declaration/declaration';
import { FIELD_CLASS } from '../rental/fields';

export interface StepProps {
    prepared: PreparedDeclaration;
    /** Something was saved: the return is prepared again */
    onChange: () => void;
    goTo: (step: DeclarationStep) => void;
}

export const CHECKBOX_CLASS = 'mt-0.5 rounded border-subtle text-brand focus:ring-primary';

/** "1 234,56" or "1234.56"; NaN when it is not a number */
export const toNumber = (value: string): number => Number(value.replace(/[\s\u00A0\u202F]/g, '').replace(',', '.'));
/** Undefined for an empty field, null for one that is not a positive amount */
export function readAmount(value: string): number | undefined | null {
    if (!value.trim()) return undefined;
    const amount = toNumber(value);
    return Number.isFinite(amount) && amount >= 0 ? amount : null;
}
/** A part of one, the way it is typed: "12.5" out of 100 */
export const asPercent = (part: number): string => String(Math.round(part * 10_000) / 100);

/** `plain`: a part of the page that holds cards of its own */
export const Card: React.FC<{ title: string; intro?: string; plain?: boolean; children?: React.ReactNode; id: string }> = ({ title, intro, plain, children, id }) => (
    <section aria-labelledby={id} className={plain ? 'space-y-4' : 'rounded-2xl bg-card border border-subtle p-5 space-y-4'}>
        <div>
            <h3 id={id} className={`scroll-mt-24 ${plain ? 'text-base' : 'text-sm'} font-semibold text-primary`}>{title}</h3>
            {intro && <p className="mt-1 text-xs text-secondary leading-relaxed">{intro}</p>}
        </div>
        {children}
    </section>
);

/** The hint is described, not named: a screen reader says the label first. Side by side in a grid, fields line up whatever the length of their labels. */
const Field: React.FC<{ label: string; hint?: string; error?: string; children: (ids: { id: string; describedBy?: string }) => React.ReactNode }> = ({ label, hint, error, children }) => {
    const id = useId();
    return (
        <div className="row-span-2 grid min-w-0 grid-rows-subgrid gap-y-1 text-xs text-secondary">
            <label htmlFor={id} className="self-end">{label}</label>
            <div className="flex min-w-0 flex-col gap-1">
                {children({ id, ...(hint || error ? { describedBy: `${id}-hint` } : {}) })}
                {error ? <span id={`${id}-hint`} role="alert" className="text-error">{error}</span> : hint && <span id={`${id}-hint`} className="text-tertiary">{hint}</span>}
            </div>
        </div>
    );
};

export const TextField: React.FC<{
    label: string;
    value: string;
    onChange: (value: string) => void;
    type?: 'text' | 'date' | 'amount' | 'url';
    hint?: string;
    /** What is wrong with it, in the place of the hint */
    error?: string;
    /** The user is done with the field: they left it, or pressed Enter */
    onDone?: () => void;
}> = ({ label, value, onChange, type = 'text', hint, error, onDone }) => (
    <Field label={label} hint={hint} error={error}>
        {({ id, describedBy }) => (
            <input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={error ? true : undefined}
                type={type === 'amount' ? 'text' : type}
                inputMode={type === 'amount' ? 'decimal' : undefined}
                autoComplete="off"
                maxLength={type === 'text' ? 80 : type === 'url' ? 500 : undefined}
                value={value}
                onChange={event => onChange(event.target.value)}
                onBlur={onDone}
                onKeyDown={onDone && (event => { if (event.key === 'Enter') onDone(); })}
                className={`${FIELD_CLASS} ${type === 'amount' ? 'tabular-nums' : ''}`}
            />
        )}
    </Field>
);

export const SelectField: React.FC<{ label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<{ value: string; label: string }>; hint?: string }> = ({ label, value, onChange, options, hint }) => (
    <Field label={label} hint={hint}>
        {({ id, describedBy }) => (
            <select id={id} aria-describedby={describedBy} value={value} onChange={event => onChange(event.target.value)} className={FIELD_CLASS}>
                {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
        )}
    </Field>
);

export const CheckField: React.FC<{ label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void }> = ({ label, hint, checked, onChange }) => {
    const id = useId();
    return (
        <div className="flex items-start gap-2 text-sm text-primary">
            <input id={id} type="checkbox" checked={checked} aria-describedby={hint ? `${id}-hint` : undefined} onChange={event => onChange(event.target.checked)} className={CHECKBOX_CLASS} />
            <div>
                <label htmlFor={id}>{label}</label>
                {hint && <span id={`${id}-hint`} className="block text-xs text-secondary">{hint}</span>}
            </div>
        </div>
    );
};

/** One of a few answers, in a box of its own; only shown, without `onPick`, when it is settled elsewhere. */
export const RadioCard: React.FC<{ name: string; value: string; chosen: boolean; onPick?: () => void; children: React.ReactNode }> = ({ name, value, chosen, onPick, children }) => {
    const className = `flex items-start gap-3 rounded-xl border p-3 text-sm text-primary ${chosen ? 'border-primary bg-subtle/50' : 'border-subtle'}`;
    return !onPick ? <div className={className}>{children}</div> : (
        <label className={`cursor-pointer hover:bg-subtle/50 ${className}`}>
            <input type="radio" name={name} value={value} checked={chosen} className="mt-0.5 border-subtle text-brand focus:ring-primary" onChange={onPick} />
            {children}
        </label>
    );
};

/** A question with a few answers, each one with what it means. */
export function RadioField<T extends string>({ label, value, onChange, options }: { label: string; value?: T; onChange: (value: T) => void; options: ReadonlyArray<{ value: T; label: string; hint: string }> }): React.ReactElement {
    const name = useId();
    return (
        <fieldset>
            <legend className="mb-2 text-xs font-medium text-secondary">{label}</legend>
            <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
                {options.map(option => (
                    <RadioCard key={option.value} name={name} value={option.value} chosen={option.value === value} onPick={() => onChange(option.value)}>
                        <span className="min-w-0">
                            {option.label}
                            <span className="mt-1 block text-xs leading-relaxed text-secondary">{option.hint}</span>
                        </span>
                    </RadioCard>
                ))}
            </div>
        </fieldset>
    );
}

/** Something folded until it is asked for. */
export const Fold: React.FC<{ title: string; open?: boolean; className?: string; children: React.ReactNode }> = ({ title, open, className, children }) => (
    <details open={open} className={className}>
        <summary className="cursor-pointer rounded text-xs font-medium text-secondary hover:text-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary">{title}</summary>
        <div className="mt-3">{children}</div>
    </details>
);

export const OfficialLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
        {children}<ExternalLink size={14} aria-hidden="true" />
    </a>
);

/** What is worth knowing of a result: a warning, or more about it. */
export const NoteList: React.FC<{ notes: ReadonlyArray<{ key: string; tone?: string; text: string }> }> = ({ notes }) => notes.length === 0 ? null : (
    <ul className="space-y-2">
        {notes.map(({ key, tone, text }) => (
            <li key={key} className="flex gap-2 text-xs text-secondary leading-relaxed">
                {tone === 'warning' ? <AlertTriangle size={14} className="text-warning shrink-0 mt-0.5" aria-hidden="true" /> : <Info size={14} className="text-tertiary shrink-0 mt-0.5" aria-hidden="true" />}
                <span>{text}</span>
            </li>
        ))}
    </ul>
);

/** A text of several lines, one item a line. */
export const LineList: React.FC<{ text: string; ordered?: boolean; small?: boolean }> = ({ text, ordered, small }) => {
    const items = text.split('\n').filter(Boolean).map(line => <li key={line}>{line}</li>);
    const className = `space-y-1 pl-5 ${small ? 'text-xs' : 'text-sm'} text-secondary leading-relaxed`;
    return ordered ? <ol className={`list-decimal ${className}`}>{items}</ol> : <ul className={`list-disc ${className}`}>{items}</ul>;
};
