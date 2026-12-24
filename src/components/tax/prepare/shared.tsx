/** Pieces shared by the steps of « Prepare my return » (Epic E58 — TGLA-384). */
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import type { PreparedDeclaration } from '../../../services/tax/declaration/declarationService';
import type { DeclarationStep } from '../../../services/tax/declaration/declaration';
import { JOINT_ID, PARTNER_ID, SELF_ID } from '../../../services/tax/household/household';
import { householdService } from '../../../services/tax/household/householdService';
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

export const Card: React.FC<{ title: string; intro?: string; children?: React.ReactNode; id: string }> = ({ title, intro, children, id }) => (
    <section aria-labelledby={id} className="rounded-2xl bg-card border border-subtle p-5 space-y-4">
        <div>
            <h3 id={id} className="text-sm font-semibold text-primary">{title}</h3>
            {intro && <p className="mt-1 text-xs text-secondary leading-relaxed">{intro}</p>}
        </div>
        {children}
    </section>
);

/** The hint is described, not named: a screen reader says the label first. */
const Field: React.FC<{ label: string; hint?: string; children: (ids: { id: string; describedBy?: string }) => React.ReactNode }> = ({ label, hint, children }) => {
    const id = useId();
    return (
        <div className="flex flex-col gap-1 text-xs text-secondary">
            <label htmlFor={id}>{label}</label>
            {children({ id, ...(hint ? { describedBy: `${id}-hint` } : {}) })}
            {hint && <span id={`${id}-hint`} className="text-tertiary">{hint}</span>}
        </div>
    );
};

export const TextField: React.FC<{
    label: string;
    value: string;
    onChange: (value: string) => void;
    type?: 'text' | 'date' | 'amount';
    hint?: string;
}> = ({ label, value, onChange, type = 'text', hint }) => (
    <Field label={label} hint={hint}>
        {({ id, describedBy }) => (
            <input
                id={id}
                aria-describedby={describedBy}
                type={type === 'date' ? 'date' : 'text'}
                inputMode={type === 'amount' ? 'decimal' : undefined}
                autoComplete="off"
                maxLength={type === 'text' ? 80 : undefined}
                value={value}
                onChange={event => onChange(event.target.value)}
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

export const OfficialLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
        {children}<ExternalLink size={14} aria-hidden="true" />
    </a>
);

/** A text of several lines, one item a line. */
export const LineList: React.FC<{ text: string; ordered?: boolean }> = ({ text, ordered }) => {
    const items = text.split('\n').filter(Boolean).map(line => <li key={line}>{line}</li>);
    const className = 'space-y-1 pl-5 text-sm text-secondary leading-relaxed';
    return ordered ? <ol className={`list-decimal ${className}`}>{items}</ol> : <ul className={`list-disc ${className}`}>{items}</ul>;
};

/** What a person of the household is called on the page. */
export function usePersonName(): (id: string) => string {
    const { t } = useTranslation();
    return id => {
        if (id === SELF_ID) return t('tax:earnedIncome.you');
        if (id === JOINT_ID) return t('tax:household.joint');
        return householdService.members().find(member => member.id === id)?.name || t(id === PARTNER_ID ? 'tax:earnedIncome.partner' : 'tax:earnedIncome.memberUnnamed');
    };
}
