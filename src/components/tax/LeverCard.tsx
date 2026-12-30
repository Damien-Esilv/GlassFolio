/**
 * One legal tax lever (Epic E55 — TGLA-364): what the law allows, what it means with the user's figures, how to do
 * it, and where the rule is written. Texts come from `tax:levers.<id>`; the card does not know the country.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Building2, CalendarClock, FileWarning, Gem, Gift, HandCoins, Landmark, PiggyBank, Scale, Shield, TrendingDown, Wallet } from 'lucide-react';
import { leverDetail, type LeverCategory, type LeverStatus, type TaxLever } from '../../services/tax/engine/levers';
import { formatLocalizedDay } from '../../utils/date';
import { AdviceBadge, AdviceCard, type AdviceTone } from './AdviceCard';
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

const STATUS_TONES: Record<LeverStatus, AdviceTone> = { act: 'positive', check: 'warning', info: 'neutral' };

export const LeverCard: React.FC<{ lever: TaxLever; currency: string; onSimulate?: () => void }> = ({ lever, currency, onSimulate }) => {
    const { t, i18n } = useTranslation();
    const { money, params } = useReportFormat(currency, { wholeAmounts: true });
    const values = params(lever.params);
    const base = `tax:levers.${lever.id}`;
    const detail = leverDetail(lever, key => i18n.exists(key));

    return (
        <AdviceCard
            id={`lever-${lever.id}`}
            icon={CATEGORY_ICONS[lever.category]}
            title={t(`${base}.title`, values)}
            badges={(
                <>
                    <AdviceBadge tone={STATUS_TONES[lever.status]}>{t(`tax:optimization.status.${lever.status}`)}</AdviceBadge>
                    {lever.saving !== undefined && lever.saving > 0 && <AdviceBadge tone="positive" strong>{t('tax:optimization.saving', { amount: money(lever.saving) })}</AdviceBadge>}
                    {lever.when && lever.status !== 'info' && (
                        <AdviceBadge tone="brand">
                            <CalendarClock size={14} aria-hidden="true" />
                            {t(`tax:optimization.when.${lever.when.kind}`, { date: formatLocalizedDay(lever.when.date, i18n.language, 'long') })}
                        </AdviceBadge>
                    )}
                </>
            )}
            how={t(`${base}.how`, values).split('\n').filter(Boolean)}
            opened={lever.status === 'act'}
            action={(
                <>
                    {lever.simulator && onSimulate && <button type="button" onClick={onSimulate} className="text-xs font-medium text-brand hover:underline">{t('tax:optimization.openSimulator')}</button>}
                    {lever.page && <Link to={lever.page} className="text-xs font-medium text-brand hover:underline">{t('tax:optimization.openPage')}</Link>}
                </>
            )}
            legalRef={lever.legalRef}
            officialUrl={lever.officialUrl}
        >
            <p className="text-xs text-secondary leading-relaxed">{t(`${base}.text`, values)}</p>
            {detail && <p className="text-xs text-primary leading-relaxed font-medium">{t(detail, values)}</p>}
        </AdviceCard>
    );
};
