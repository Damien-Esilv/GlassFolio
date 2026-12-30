/** What a whole page is about, chosen beside its title: a tax year (Epic E55), or whose estate it is (Epic E60). */
import React from 'react';
import { ChevronDown } from 'lucide-react';

interface PageSelectProps {
    /** Read out */
    label: string;
    value?: string;
    options: ReadonlyArray<{ value: string; label: string }>;
    onChange: (value: string) => void;
    className?: string;
}

export const PageSelect: React.FC<PageSelectProps> = ({ label, value, options, onChange, className = '' }) => (
    <div className={`relative max-w-full ${className}`}>
        <select
            value={value}
            aria-label={label}
            onChange={event => onChange(event.target.value)}
            className="appearance-none max-w-full text-ellipsis bg-subtle text-primary border border-subtle rounded-lg px-4 py-2 pr-10 text-sm font-medium focus:ring-primary focus:border-primary cursor-pointer"
        >
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary pointer-events-none" />
    </div>
);
