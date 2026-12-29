import React, { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BadgeCheck, ChevronDown, ExternalLink } from 'lucide-react';
import { useStoredRates } from '../../hooks/useTaxRates';
import { getRegistryInfo } from '../../services/tax/registry/loadRegistry';
import { taxRateService } from '../../services/tax/registry/taxRateService';
import type { JurisdictionId } from '../../services/tax/jurisdictions';

interface TaxRegistryBadgeProps {
    jurisdiction: JurisdictionId;
    taxYear: string;
}

/**
 * Which rates the figures use (Epic E55 — TGLA-353): the vintage, its revision, the date its sources were last
 * checked, and the sources themselves on demand. It is on every tax page: it starts the weekly check of the rates, and
 * says what changed since this version of the app (Epic E59 — TGLA-393).
 */
export const TaxRegistryBadge: React.FC<TaxRegistryBadgeProps> = ({ jurisdiction, taxYear }) => {
    const { t, i18n } = useTranslation(['tax']);
    const [open, setOpen] = useState(false);
    const panelId = useId();
    const { items } = useStoredRates();
    useEffect(() => { void taxRateService.check(jurisdiction); }, [jurisdiction]);
    const info = getRegistryInfo(jurisdiction, taxYear);
    if (!info) return null;

    const verifiedOn = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${info.lastVerifiedAt}T00:00:00Z`));
    const vintage = info.carriedOver
        ? t('tax:registry.carriedOver', { year: info.entryTaxYear })
        : t('tax:registry.vintage', { year: info.entryTaxYear });

    const ratesUrl = `/tax/rates?year=${taxYear}`;
    const waiting = items.filter(change => change.jurisdiction === jurisdiction && change.state === 'proposed').length;
    const corrections = info.corrections ?? 0;

    return (
        <div className="text-xs">
            <button
                type="button"
                onClick={() => setOpen(value => !value)}
                aria-expanded={open}
                aria-controls={panelId}
                className="inline-flex max-w-full items-start gap-2 rounded-lg border border-border bg-subtle px-2.5 py-1.5 text-left text-secondary hover:text-primary focus:outline-hidden focus:ring-2 focus:ring-primary transition-colors"
            >
                <BadgeCheck size={14} className="mt-px text-brand shrink-0" aria-hidden="true" />
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                    <span className="font-medium text-primary">{vintage}</span>
                    <span>{t('tax:registry.revision', { revision: info.revision })}</span>
                    <span>{t('tax:registry.verifiedOn', { date: verifiedOn })}</span>
                    {info.status === 'provisional' && <span className="text-warning">{t('tax:registry.provisional')}</span>}
                </span>
                <ChevronDown size={14} className={`mt-px shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {(waiting > 0 || corrections > 0) && (
                <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                    {waiting > 0 && <Link to={ratesUrl} className="font-medium text-warning hover:underline">{t('tax:rates.waiting', { count: waiting })}</Link>}
                    {corrections > 0 && <Link to={ratesUrl} className="text-brand hover:underline">{t('tax:rates.updated', { count: corrections })}</Link>}
                </p>
            )}
            {open && (
                <div id={panelId} className="mt-2 rounded-lg border border-border bg-card p-3 space-y-2">
                    <p className="text-tertiary">
                        {t('tax:registry.bundled')}
                    </p>
                    <Link to={ratesUrl} className="inline-block text-brand hover:underline">{t('tax:rates.seeAll')}</Link>
                    <ul className="space-y-1.5">
                        {info.sources.map(source => (
                            <li key={source.id}>
                                <a
                                    href={source.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-start gap-1 text-primary hover:text-brand"
                                >
                                    <ExternalLink size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                                    <span>{source.sourceName}</span>
                                </a>
                                <p className="text-tertiary pl-4">{source.officialReference}</p>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
};
