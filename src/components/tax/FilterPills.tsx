/** One of a few filters, as pills (tax guide, Epic E55; solutions of an estate, Epic E60). */
import React from 'react';

interface FilterPillsProps<Id extends string> {
    /** Read out */
    label: string;
    options: ReadonlyArray<{ id: Id; label: string }>;
    current: Id;
    onPick: (id: Id) => void;
}

export function FilterPills<Id extends string>({ label, options, current, onPick }: FilterPillsProps<Id>): React.ReactElement {
    return (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
            {options.map(option => (
                <button
                    key={option.id}
                    type="button"
                    aria-pressed={current === option.id}
                    onClick={() => onPick(option.id)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors focus:outline-hidden focus:ring-2 focus:ring-primary ${current === option.id ? 'bg-brand/10 border-brand/40 text-brand' : 'border-subtle text-secondary hover:text-primary'}`}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}
