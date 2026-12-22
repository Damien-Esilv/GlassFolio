/**
 * A drop-down list of options to tick one by one, for any filter with more than four or five choices
 * (asset classes, ETFs to compare…): one compact button instead of a row of tags that wraps over several lines.
 * Nothing ticked means "all". The list opens and closes at once, without any fade.
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';

export interface MultiSelectOption {
    id: string;
    label: string;
    /** CSS colour of the dot before the label (a series colour), if any */
    color?: string;
    /** Number shown after the label (lines held…) */
    count?: number;
}

interface Props {
    options: MultiSelectOption[];
    /** Ticked ids; empty means everything */
    selected: string[];
    onChange: (selected: string[]) => void;
    /** Accessible name and visible prefix of the button */
    label: string;
    /** Text when nothing is ticked (default: "All") */
    allLabel?: string;
    /** Count shown next to "All" */
    allCount?: number;
    /** At least one option must stay ticked (no "All" entry) */
    required?: boolean;
    className?: string;
    testId?: string;
}

export const MultiSelectDropdown: React.FC<Props> = ({
    options, selected, onChange, label, allLabel, allCount, required = false, className = '', testId,
}) => {
    const { t } = useTranslation('common');
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const listId = useId();
    useEscapeKey(() => setOpen(false), open);

    useEffect(() => {
        if (!open) return;
        const onDown = (event: MouseEvent): void => {
            if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);

    const all = allLabel ?? t('multiSelect.all');
    const chosen = options.filter(option => selected.includes(option.id));
    const summary = chosen.length === 0
        ? all
        : chosen.length === 1
            ? chosen[0].label
            : t('multiSelect.selected', { count: chosen.length });

    const toggle = (id: string): void => {
        const next = selected.includes(id) ? selected.filter(entry => entry !== id) : [...selected, id];
        if (required && next.length === 0) return;
        onChange(next);
    };

    return (
        <div ref={root} className={`relative ${className}`} data-testid={testId}>
            <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => setOpen(value => !value)}
                className="w-full inline-flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm bg-subtle text-primary border border-subtle focus:outline-hidden focus:ring-2 focus:ring-primary focus:border-primary"
            >
                <span className="flex items-center gap-2 min-w-0">
                    <span className="text-tertiary shrink-0">{label}</span>
                    <span className="flex items-center -space-x-1 shrink-0">
                        {chosen.slice(0, 4).map(option => option.color && (
                            <span key={option.id} className="inline-block h-2.5 w-2.5 rounded-full ring-2 ring-subtle" style={{ backgroundColor: option.color }} />
                        ))}
                    </span>
                    <span className="font-semibold truncate">{summary}</span>
                </span>
                <ChevronDown size={16} className={`text-tertiary shrink-0 ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <ul
                    id={listId}
                    role="listbox"
                    aria-multiselectable="true"
                    aria-label={label}
                    className="absolute z-40 mt-1 min-w-full w-max max-w-xs max-h-80 overflow-y-auto rounded-xl border border-subtle bg-card shadow-float py-1"
                >
                    {!required && (
                        <li>
                            <button
                                type="button"
                                role="option"
                                aria-selected={chosen.length === 0}
                                onClick={() => onChange([])}
                                className="w-full flex items-center gap-3 px-3 py-2 text-sm text-left hover:bg-subtle"
                            >
                                <Tick on={chosen.length === 0} />
                                <span className="flex-1 font-semibold text-primary">{all}</span>
                                {allCount !== undefined && <span className="text-xs tabular-nums text-tertiary">{allCount}</span>}
                            </button>
                        </li>
                    )}
                    {options.map(option => {
                        const on = selected.includes(option.id);
                        return (
                            <li key={option.id}>
                                <button
                                    type="button"
                                    role="option"
                                    aria-selected={on}
                                    onClick={() => toggle(option.id)}
                                    className="w-full flex items-center gap-3 px-3 py-2 text-sm text-left hover:bg-subtle"
                                >
                                    <Tick on={on} />
                                    {option.color && <span className="inline-block h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: option.color }} />}
                                    <span className="flex-1 text-primary">{option.label}</span>
                                    {option.count !== undefined && <span className="text-xs tabular-nums text-tertiary">{option.count}</span>}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

const Tick: React.FC<{ on: boolean }> = ({ on }) => (
    <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border ${on ? 'bg-primary border-primary text-on-primary' : 'border-subtle bg-card'}`} aria-hidden="true">
        {on && <Check size={14} strokeWidth={3} />}
    </span>
);

export default MultiSelectDropdown;
