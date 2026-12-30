/**
 * A page made of steps (« Prepare my return », Epic E58; « Inheritance », Epic E60): the steps beside what the current one
 * asks, one below the other on a phone. Moving to another step takes the focus to its title.
 */
import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import Button from '../Button';
import { STAGGER_DELAY_MS } from '../../constants/animations';

export interface PageStep<Id extends string> {
    id: Id;
    label: string;
    /** Confirmed, or changed since; `label` is read out */
    status?: { tone: 'positive' | 'warning'; label: string };
}

interface StepsLayoutProps<Id extends string> {
    /** Name of the list of steps, read out */
    label: string;
    steps: ReadonlyArray<PageStep<Id>>;
    current: Id;
    onPick: (id: Id) => void;
    intro: string;
    /** Under the title: what is happening to the step */
    notice?: React.ReactNode;
    /** What leads to the next step; « Next » when absent */
    next?: React.ReactNode;
    busy?: boolean;
    children: React.ReactNode;
}

const TONES = { positive: 'border-positive/40 bg-positive/10 text-positive', warning: 'border-warning/40 bg-warning/10 text-warning' } as const;

export function StepsLayout<Id extends string>({ label, steps, current, onPick, intro, notice, next, busy, children }: StepsLayoutProps<Id>): React.ReactElement {
    const { t } = useTranslation();
    const heading = useRef<HTMLHeadingElement>(null);
    const shown = useRef(current);
    const index = steps.findIndex(({ id }) => id === current);
    const following = steps[index + 1];

    useEffect(() => {
        if (shown.current === current) return;
        shown.current = current;
        // A link to a block of the step has already scrolled to it (`ScrollToTop`)
        heading.current?.focus({ preventScroll: window.location.hash !== '' });
        // On a phone the steps scroll sideways: the current one stays in sight
        document.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    }, [current]);

    return (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] animate-slide-in-left" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
            <nav aria-label={label} className="min-w-0 rounded-2xl border border-subtle bg-card p-2 lg:sticky lg:top-24">
                <ol className="relative flex gap-1 overflow-x-auto lg:flex-col">
                    {steps.map(({ id, label: name, status }, position) => (
                        <li key={id} className="shrink-0">
                            <button type="button" aria-current={id === current ? 'step' : undefined} onClick={() => onPick(id)}
                                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${id === current ? 'bg-subtle text-primary' : 'text-secondary hover:text-primary'}`}>
                                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums ${status ? TONES[status.tone] : 'border-subtle'}`} aria-hidden="true">
                                    {status?.tone === 'positive' ? <Check size={14} /> : position + 1}
                                </span>
                                {name}
                                {status && <span className="sr-only">{status.label}</span>}
                            </button>
                        </li>
                    ))}
                </ol>
            </nav>

            <div className="min-w-0 space-y-6" aria-busy={busy}>
                <div>
                    <h2 ref={heading} tabIndex={-1} className="text-xl font-bold text-primary focus:outline-hidden">{steps[index]?.label}</h2>
                    <p className="mt-1 text-sm text-secondary">{intro}</p>
                    {notice}
                </div>
                {children}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-4">
                    {index > 0 ? <Button variant="ghost" onClick={() => onPick(steps[index - 1].id)}><ArrowLeft size={16} aria-hidden="true" />{t('common:buttons.back')}</Button> : <span />}
                    {next !== undefined ? next : following && <Button onClick={() => onPick(following.id)}>{t('common:buttons.next')}<ArrowRight size={16} aria-hidden="true" /></Button>}
                </div>
            </div>
        </div>
    );
}
