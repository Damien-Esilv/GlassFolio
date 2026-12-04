/**
 * Net worth on the dashboard (Epic E09 — TGLA-289): assets, the user's share of the capital due, net worth and the
 * net equity of each asset a loan financed. Hidden while there is no loan. Loaded lazily with its texts.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Landmark } from 'lucide-react';
import type { NetWorthSummary } from '../../services/liabilities/liabilityService';
import { THEME_INTENT } from '../../constants/themeTokens';
import { formatCurrency } from '../../utils/currency';
import { useData } from '../../context/DataContext';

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
    return (
        <section className={card} data-testid="net-worth-widget">
            <div className="flex items-center justify-between mb-4">
                <h2 className="flex items-center gap-2 text-sm font-bold text-primary"><Landmark size={16} />{t('liabilities:widget.title')}</h2>
                <Link to="/liabilities" className="text-xs font-semibold text-brand hover:underline">{t('liabilities:widget.open')}</Link>
            </div>
            <div className="grid grid-cols-3 gap-4">
                <div><p className={label}>{t('liabilities:kpi.assets')}</p><p className="text-lg font-bold tabular-nums text-primary">{money(summary.totalAssets)}</p></div>
                <div><p className={label}>{t('liabilities:kpi.debt')}</p><p className={`text-lg font-bold tabular-nums ${THEME_INTENT.negative.text}`}>{money(summary.totalLiabilities)}</p></div>
                <div><p className={label}>{t('liabilities:kpi.netWorth')}</p><p className={`text-2xl font-bold tabular-nums ${summary.netWorth >= 0 ? THEME_INTENT.positive.text : THEME_INTENT.negative.text}`}>{money(summary.netWorth)}</p></div>
            </div>
            {summary.linkedEquity.length > 0 && (
                <ul className="mt-4 space-y-1 text-sm">
                    {summary.linkedEquity.map(item => (
                        <li key={item.instrumentId} className="flex justify-between rounded-lg bg-subtle px-3 py-2">
                            <span className="text-secondary">{names.get(item.instrumentId) ?? item.instrumentId}</span>
                            <span className="tabular-nums text-primary">{t('liabilities:widget.equity', { value: money(item.assetValue), debt: money(item.debt), equity: money(item.equity) })}</span>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};

export default NetWorthWidget;
