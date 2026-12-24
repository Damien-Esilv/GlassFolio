/** One rate that changed since this version of the app (Epic E59 — TGLA-393): before, after, source, effect, and the user's answer. */
import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import Button from '../../Button';
import { rateText } from '../../../services/tax/export/rateText';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import type { RateEffect } from '../../../services/tax/rateEffect';
import type { RateChange } from '../../../services/tax/registry/rateCorrections';
import type { RegistryParam } from '../../../services/tax/registry/schema';
import { taxRateService } from '../../../services/tax/registry/taxRateService';
import { formatLocalizedDay } from '../../../utils/date';
import { useReportFormat } from '../TaxReportView';
import { OfficialLink } from '../prepare/shared';
import { RateForm } from './RateForm';

const Value: React.FC<{ lines: string[]; strong?: boolean }> = ({ lines, strong }) => (
    <span className={`flex flex-col tabular-nums ${strong ? 'font-semibold text-primary' : 'text-secondary'}`}>{lines.map(line => <span key={line}>{line}</span>)}</span>
);

export const RateChangeCard: React.FC<{ change: RateChange; param: Exclude<RegistryParam, { kind: 'ratio' }>; effect?: RateEffect | null }> = ({ change, param, effect }) => {
    const { t, i18n } = useTranslation();
    const id = useId();
    const { currency } = getJurisdiction(change.jurisdiction);
    const { money } = useReportFormat(currency);
    const [typing, setTyping] = useState(false);
    const lines = (value: RateChange['previous']): string[] => rateText((key, params) => t(key, params ?? {}), i18n.language, currency, param, value);
    const proposed = change.state === 'proposed';
    const reason = change.origin === 'manual' ? 'manual' : !proposed ? 'applied' : change.value === undefined ? 'pageChanged' : 'proposed';

    return (
        <article aria-labelledby={id} className={`rounded-xl border p-4 space-y-3 ${proposed ? 'border-warning/30 bg-warning/5' : 'border-subtle bg-card'}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 id={id} className="text-sm font-semibold text-primary">
                    <span className="text-secondary font-normal">{t(`tax:rates.groups.${change.jurisdiction}.${change.path.split('.')[0]}`)} · </span>
                    {t(`tax:rates.labels.${change.jurisdiction}.${change.path}`)}
                </h3>
                <span className="text-xs text-secondary">{t('tax:rates.change.year', { year: change.taxYear })}</span>
            </div>
            <p className="text-xs text-secondary leading-relaxed">{t(`tax:rates.change.${reason}`)}</p>
            <div className="flex flex-wrap items-center gap-3 text-sm">
                <Value lines={lines(change.previous)} />
                {change.value !== undefined && <><ArrowRight size={16} className="text-tertiary shrink-0" aria-label={t('tax:rates.change.becomes')} /><Value lines={lines(change.value)} strong /></>}
            </div>
            {effect && (
                <p className="text-xs text-secondary">
                    {effect.with === effect.without
                        ? t('tax:rates.change.noEffect', { year: change.taxYear })
                        : t('tax:rates.change.effect', { year: change.taxYear, before: money(effect.without), after: money(effect.with) })}
                </p>
            )}
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-tertiary">
                <OfficialLink href={change.sourceUrl}>{new URL(change.sourceUrl).hostname.replace(/^www\./, '')}</OfficialLink>
                {change.effectiveFrom && <span>{t(change.value === undefined ? 'tax:rates.change.pageUpdated' : 'tax:rates.change.effectiveFrom', { date: formatLocalizedDay(change.effectiveFrom, i18n.language) })}</span>}
            </p>
            {typing ? (
                <RateForm jurisdiction={change.jurisdiction} taxYear={change.taxYear} path={change.path} param={param} sourceUrl={change.sourceUrl} onDone={() => setTyping(false)} />
            ) : (
                <div className="flex flex-wrap gap-2">
                    {proposed && change.value !== undefined && <Button size="sm" onClick={() => { void taxRateService.accept(change.id); }}>{t('tax:rates.change.accept')}</Button>}
                    {proposed && change.value === undefined && <Button size="sm" onClick={() => setTyping(true)}>{t('tax:rates.change.enter')}</Button>}
                    <Button size="sm" variant="secondary" onClick={() => { void taxRateService.dismiss(change.id); }}>{t(proposed ? 'tax:rates.change.keep' : 'tax:rates.change.undo')}</Button>
                </div>
            )}
        </article>
    );
};
