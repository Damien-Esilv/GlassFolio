/**
 * Something the user can do to pay less (Epic E55 — TGLA-364; Epic E60 — TGLA-434): what it is, what it means for them,
 * how to do it, and where the rule is written.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ExternalLink } from 'lucide-react';

const TONES = {
    positive: 'bg-positive/10 text-positive',
    warning: 'bg-warning/10 text-warning',
    neutral: 'bg-subtle text-secondary',
    brand: 'bg-brand/10 text-brand',
} as const;
export type AdviceTone = keyof typeof TONES;

export const AdviceBadge: React.FC<{ tone: AdviceTone; strong?: boolean; children: React.ReactNode }> = ({ tone, strong, children }) => (
    <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full tabular-nums ${strong ? 'font-semibold' : 'font-medium'} ${TONES[tone]}`}>{children}</span>
);

interface AdviceCardProps {
    /** Unique on the page */
    id: string;
    icon: React.ReactNode;
    title: string;
    /** Under a title of the page, or of one of its parts */
    level?: 3 | 4;
    badges?: React.ReactNode;
    /** One step after the other */
    how: readonly string[];
    opened?: boolean;
    /** Beside « How to do it » */
    action?: React.ReactNode;
    legalRef?: string;
    officialUrl?: string;
    children: React.ReactNode;
}

export const AdviceCard: React.FC<AdviceCardProps> = ({ id, icon, title, level = 3, badges, how, opened = false, action, legalRef, officialUrl, children }) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(opened);
    const Title = `h${level}` as const;
    return (
        <article className="rounded-2xl bg-card border border-subtle p-5 space-y-3">
            <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-brand/10 text-brand shrink-0">{icon}</div>
                <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <Title className="font-semibold text-primary text-sm">{title}</Title>
                        {badges}
                    </div>
                    {children}
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pl-11">
                <button
                    type="button"
                    onClick={() => setOpen(value => !value)}
                    aria-expanded={open}
                    aria-controls={id}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                >
                    <ChevronDown size={14} aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
                    {t('tax:optimization.how')}
                </button>
                {action}
                {officialUrl && (
                    <a href={officialUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary">
                        <ExternalLink size={14} aria-hidden="true" />
                        {t('tax:optimization.officialSource')}
                    </a>
                )}
                {legalRef && <span className="text-xs text-tertiary">{legalRef}</span>}
            </div>

            {open && (
                <ol id={id} className="pl-11 space-y-1 list-decimal list-inside text-xs text-secondary leading-relaxed">
                    {how.map(step => <li key={step}>{step}</li>)}
                </ol>
            )}
        </article>
    );
};
