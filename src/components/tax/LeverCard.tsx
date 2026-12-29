/**
 * One legal tax lever (Epic E55 — TGLA-364): what the law allows, what it means with the user's figures, how to do
 * it, and where the rule is written. Texts come from `tax:levers.<id>`; the card does not know the country.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Building2, CalendarClock, ChevronDown, ExternalLink, FileWarning, Gem, Gift, HandCoins, Landmark, PiggyBank, Scale, Shield, TrendingDown, Wallet,
} from 'lucide-react';
import type { LeverCategory, LeverStatus, TaxLever } from '../../services/tax/engine/levers';
import { formatLocalizedDay } from '../../utils/date';
import { useReportFormat } from './TaxReportView';

const CATEGORY_ICONS: Record<LeverCategory, React.ReactNode> = {
    regime: <Scale size={16} aria-hidden="true" />,
    losses: <TrendingDown size={16} aria-hidden="true" />,
    wrappers: <Shield size={16} aria-hidden="true" />,
    income: <Wallet size={16} aria-hidden="true" />,
    retirement: <PiggyBank size={16} aria-hidden="true" />,
    property: <Building2 size={16} aria-hidden="true" />,
    crypto: <HandCoins size={16} aria-hidden="true" />,
    movables: <Gem size={16} aria-hidden="true" />,
    household: <Gift size={16} aria-hidden="true" />,
    estate: <Landmark size={16} aria-hidden="true" />,
    compliance: <FileWarning size={16} aria-hidden="true" />,
};

const STATUS_CLASSES: Record<LeverStatus, string> = {
    act: 'bg-positive/10 text-positive',
    check: 'bg-warning/10 text-warning',
    info: 'bg-subtle text-secondary',
};

export const LeverCard: React.FC<{ lever: TaxLever; currency: string; onSimulate?: () => void }> = ({ lever, currency, onSimulate }) => {
    const { t, i18n } = useTranslation();
    const { money, params } = useReportFormat(currency, { wholeAmounts: true });
    const [open, setOpen] = useState(lever.status === 'act');
    const values = params(lever.params);
    const base = `tax:levers.${lever.id}`;
    const detail = lever.detailKey ?? (lever.status !== 'info' && i18n.exists(`${base}.detail`) ? 'detail' : null);
    const steps = t(`${base}.how`, values).split('\n').filter(Boolean);
    const panelId = `lever-${lever.id}`;

    return (
        <article className="rounded-2xl bg-card border border-subtle p-5 space-y-3">
            <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-brand/10 text-brand shrink-0">{CATEGORY_ICONS[lever.category]}</div>
                <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-primary text-sm">{t(`${base}.title`, values)}</h3>
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_CLASSES[lever.status]}`}>{t(`tax:optimization.status.${lever.status}`)}</span>
                        {lever.saving !== undefined && lever.saving > 0 && (
                            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-positive/10 text-positive tabular-nums">
                                {t('tax:optimization.saving', { amount: money(lever.saving) })}
                            </span>
                        )}
                        {lever.when && lever.status !== 'info' && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-brand/10 text-brand">
                                <CalendarClock size={14} aria-hidden="true" />
                                {t(`tax:optimization.when.${lever.when.kind}`, { date: formatLocalizedDay(lever.when.date, i18n.language, 'long') })}
                            </span>
                        )}
                    </div>
                    <p className="text-xs text-secondary leading-relaxed">{t(`${base}.text`, values)}</p>
                    {detail && <p className="text-xs text-primary leading-relaxed font-medium">{t(`${base}.${detail}`, values)}</p>}
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pl-11">
                <button
                    type="button"
                    onClick={() => setOpen(value => !value)}
                    aria-expanded={open}
                    aria-controls={panelId}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                >
                    <ChevronDown size={14} aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
                    {t('tax:optimization.how')}
                </button>
                {lever.simulator && onSimulate && (
                    <button type="button" onClick={onSimulate} className="text-xs font-medium text-brand hover:underline">
                        {t('tax:optimization.openSimulator')}
                    </button>
                )}
                {lever.officialUrl && (
                    <a href={lever.officialUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary">
                        <ExternalLink size={14} aria-hidden="true" />
                        {t('tax:optimization.officialSource')}
                    </a>
                )}
                {lever.legalRef && <span className="text-xs text-tertiary">{lever.legalRef}</span>}
            </div>

            {open && (
                <ol id={panelId} className="pl-11 space-y-1 list-decimal list-inside text-xs text-secondary leading-relaxed">
                    {steps.map(step => <li key={step}>{step}</li>)}
                </ol>
            )}
        </article>
    );
};
