/**
 * Net worth on the dashboard (Epic E09 — TGLA-289, reworked in TGLA-300): net worth first, assets and the user's
 * share of the capital due beside it, then each asset a loan financed with how much of that loan is paid back,
 * from 0 % (all due) to 100 % (repaid). Hidden while there is no loan. Loaded lazily with its texts.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight } from 'lucide-react';
import type { NetWorthSummary } from '../../services/liabilities/liabilityService';
import { THEME_INTENT } from '../../constants/themeTokens';
import { staggerDelayMs } from '../../constants/animations';
import { formatCurrency } from '../../utils/currency';
import { useData } from '../../context/DataContext';
import AnimatedCounter from '../AnimatedCounter';

const card = 'rounded-2xl bg-card p-6 shadow-lg border border-border';
const label = 'text-[11px] font-bold uppercase tracking-wider text-tertiary';

const NetWorthWidget: React.FC<{ currency: string; locale: string }> = ({ currency, locale }) => {
    const { t } = useTranslation();
    const { positions } = useData();
    const [summary, setSummary] = useState<NetWorthSummary | null>(null);
    const names = useMemo(() => new Map(positions.filter(p => p.instrumentId).map(p => [p.instrumentId as string, p.instrument || p.symbol])), [positions]);

    useEffect(() => {
        let alive = true;
        void (async () => {
            await import('../../pages/liabilities/liabilitiesI18n');
            const { db } = await import('../../services/db');
            if (!db.getLiabilities().length) { if (alive) setSummary(null); return; }
            const { liabilityService } = await import('../../services/liabilities/liabilityService');
            const result = await liabilityService.getNetWorth(currency);
            if (alive) setSummary(result);
        })();
        return () => { alive = false; };
    }, [currency, positions]);

    if (!summary) return null;
    const money = (value: number): string => formatCurrency(value, currency, locale, { maximumFractionDigits: 0 });
    const counter = { maximumFractionDigits: 0 };
    return (
        <section className={`${card} space-y-5 animate-fade-in-up`} data-testid="net-worth-widget">
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-secondary text-sm font-medium">{t('liabilities:widget.title')}</h3>
                <Link to="/liabilities" className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
                    {t('liabilities:widget.open')}<ArrowUpRight size={14} aria-hidden="true" />
                </Link>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                <AnimatedCounter
                    value={summary.netWorth}
                    currency={currency}
                    locale={locale}
                    options={counter}
                    className={`block text-3xl font-bold tabular-nums ${summary.netWorth >= 0 ? 'text-primary' : THEME_INTENT.negative.text}`}
                />
                <dl className="flex gap-6 text-sm">
                    <div>
                        <dt className={label}>{t('liabilities:kpi.assets')}</dt>
                        <dd className="font-semibold tabular-nums text-primary"><AnimatedCounter value={summary.totalAssets} currency={currency} locale={locale} options={counter} /></dd>
                    </div>
                    <div>
                        <dt className={label}>{t('liabilities:widget.debt')}</dt>
                        <dd className="font-semibold tabular-nums text-primary"><AnimatedCounter value={summary.totalLiabilities} currency={currency} locale={locale} options={counter} /></dd>
                    </div>
                </dl>
            </div>

            {summary.linkedEquity.length > 0 && (
                <ul className="space-y-4 pt-4 border-t border-subtle">
                    {summary.linkedEquity.map((item, index) => {
                        const name = names.get(item.instrumentId) ?? item.instrumentId;
                        const percent = Math.round(item.repaidShare * 100);
                        return (
                            <li key={item.instrumentId} className="animate-row-in space-y-2" style={{ animationDelay: `${staggerDelayMs(index)}ms` }}>
                                <div className="flex items-baseline justify-between gap-3 text-sm">
                                    <span className="font-semibold text-primary truncate">{name}</span>
                                    <span className="text-xs text-tertiary tabular-nums shrink-0">{t('liabilities:widget.repaid', { percent })}</span>
                                </div>
                                <div
                                    className="h-2 rounded-full bg-subtle overflow-hidden"
                                    role="progressbar"
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={percent}
                                    aria-label={t('liabilities:widget.repaidLabel', { name })}
                                >
                                    <div
                                        className="h-full rounded-full bg-primary animate-grow-width"
                                        style={{ '--target-width': `${percent}%` } as React.CSSProperties}
                                    />
                                </div>
                                <div className="flex flex-wrap justify-between gap-x-3 text-[11px] text-tertiary tabular-nums">
                                    <span>{t('liabilities:widget.value', { value: money(item.assetValue) })}</span>
                                    <span>{t('liabilities:widget.due', { debt: money(item.debt) })}</span>
                                    <span className="font-semibold text-secondary">{t('liabilities:widget.owned', { equity: money(item.equity) })}</span>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
};

export default NetWorthWidget;
