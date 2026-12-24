/**
 * « Rates used » (Epic E59 — TGLA-393): every rate and threshold of a tax year with its source, what changed since this
 * version of the app, and the check the app runs itself with the official sources.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, Pencil, RefreshCw, Search } from 'lucide-react';
import Button from '../components/Button';
import { OfficialLink } from '../components/tax/prepare/shared';
import { RateChangeCard } from '../components/tax/rates/RateChangeCard';
import { RateForm } from '../components/tax/rates/RateForm';
import { FIELD_CLASS } from '../components/tax/rental/fields';
import { TaxYearPicker } from '../components/tax/TaxYearPicker';
import { useStoredRates } from '../hooks/useTaxRates';
import { useTaxYear } from '../hooks/useTaxReport';
import { rateText } from '../services/tax/export/rateText';
import { getJurisdiction, type JurisdictionId } from '../services/tax/jurisdictions';
import { rateEffect, type RateEffect } from '../services/tax/rateEffect';
import { resolveRegistryEntry } from '../services/tax/registry/loadRegistry';
import type { RateChange } from '../services/tax/registry/rateCorrections';
import { listParams, type RegistryParam } from '../services/tax/registry/schema';
import { taxRateService, type RateCheckResult } from '../services/tax/registry/taxRateService';
import type { FiscalProfile } from '../types/types.backend';
import { formatLocalizedDay } from '../utils/date';

const paramOf = (change: RateChange): RegistryParam | undefined =>
    listParams(resolveRegistryEntry(change.jurisdiction, change.taxYear)?.entry.params ?? ({} as never)).find(({ path }) => path === change.path)?.param;

const TaxRates: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { profile, jurisdiction, years, taxYear, setTaxYear } = useTaxYear();

    return (
        <div className="space-y-6 w-full">
            <Link to={`/tax${taxYear ? `?year=${taxYear}` : ''}`} className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary">
                <ChevronLeft size={14} aria-hidden="true" />{t('tax:hub.title')}
            </Link>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-subtle">
                <div className="space-y-1">
                    <h1 className="text-3xl font-bold text-primary">{t('tax:rates.title')}</h1>
                    <p className="text-sm text-secondary">{t('tax:rates.subtitle')}</p>
                </div>
                {jurisdiction && taxYear && <TaxYearPicker jurisdiction={jurisdiction} years={years} value={taxYear} onChange={setTaxYear} />}
            </div>
            {jurisdiction && taxYear ? (
                <>
                    <SourceCheck jurisdiction={jurisdiction} />
                    <Changes jurisdiction={jurisdiction} profile={profile} />
                    <RateList key={`${jurisdiction}:${taxYear}`} jurisdiction={jurisdiction} taxYear={taxYear} />
                </>
            ) : (
                <div className="rounded-xl bg-brand/10 border border-brand/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex-1">
                        <h2 className="text-sm font-semibold text-primary mb-1">{t('tax:hub.profileRequired')}</h2>
                        <p className="text-xs text-secondary">{t('tax:hub.profileRequiredDesc')}</p>
                    </div>
                    <Button size="sm" onClick={() => navigate('/settings?tab=fiscal')}>{t('tax:hub.goToSettings')}</Button>
                </div>
            )}
        </div>
    );
};

/** When the sources were last asked, a button to ask them now, and the weekly check on or off. */
const SourceCheck: React.FC<{ jurisdiction: JurisdictionId }> = ({ jurisdiction }) => {
    const { t, i18n } = useTranslation();
    useStoredRates();
    const { automatic, checkedAt } = taxRateService.status(jurisdiction);
    const [checking, setChecking] = useState(false);
    const [result, setResult] = useState<RateCheckResult | null>(null);

    const check = async (): Promise<void> => {
        setChecking(true);
        setResult(await taxRateService.check(jurisdiction, { force: true }));
        setChecking(false);
    };
    const outcome = !result ? null
        : result.state === 'unreachable' ? t('tax:rates.check.unreachable')
            : [
                result.applied + result.proposed === 0 ? t('tax:rates.check.nothing') : null,
                result.applied > 0 ? t('tax:rates.check.applied', { count: result.applied }) : null,
                result.proposed > 0 ? t('tax:rates.check.proposed', { count: result.proposed }) : null,
                result.failed > 0 ? t('tax:rates.check.failed', { count: result.failed }) : null,
            ].filter(Boolean).join(' ');

    return (
        <section aria-labelledby="rate-check" className="rounded-2xl bg-card border border-subtle p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                    <h2 id="rate-check" className="text-sm font-semibold text-primary">{t('tax:rates.check.title')}</h2>
                    <p className="text-xs text-secondary leading-relaxed max-w-prose">{t(`tax:rates.check.intro.${jurisdiction}`)}</p>
                    <p className="text-xs text-tertiary">{checkedAt ? t('tax:rates.check.last', { date: formatLocalizedDay(checkedAt, i18n.language) }) : t('tax:rates.check.never')}</p>
                </div>
                <Button size="sm" variant="secondary" disabled={checking} onClick={() => { void check(); }}>
                    <RefreshCw size={14} className={checking ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
                    {t(checking ? 'tax:rates.check.running' : 'tax:rates.check.now')}
                </Button>
            </div>
            {outcome && <p role="status" className="text-xs text-primary">{outcome}</p>}
            <div className="flex items-center justify-between gap-3 border-t border-subtle pt-4">
                <span id="rate-check-automatic" className="text-sm text-primary">{t('tax:rates.check.automatic')}</span>
                <button
                    type="button"
                    role="switch"
                    aria-checked={automatic}
                    aria-labelledby="rate-check-automatic"
                    onClick={() => { void taxRateService.setAutomatic(!automatic); }}
                    className={`relative w-11 h-6 rounded-full shrink-0 transition-colors focus:outline-hidden focus:ring-2 focus:ring-primary ${automatic ? 'bg-primary' : 'bg-subtle border border-subtle'}`}
                >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-card transition-transform ${automatic ? 'translate-x-5' : ''}`} />
                </button>
            </div>
        </section>
    );
};

/** What waits for an answer first, then what is in force. */
const Changes: React.FC<{ jurisdiction: JurisdictionId; profile: FiscalProfile }> = ({ jurisdiction, profile }) => {
    const { t } = useTranslation();
    const { items } = useStoredRates();
    const changes = useMemo(
        () => taxRateService.changes(jurisdiction).filter(({ state }) => state !== 'dismissed').sort((a, b) => Number(b.state === 'proposed') - Number(a.state === 'proposed')),
        [jurisdiction, items], // eslint-disable-line react-hooks/exhaustive-deps -- the service reads the items
    );
    const [effects, setEffects] = useState<Record<string, RateEffect | null>>({});

    useEffect(() => {
        let cancelled = false;
        // One after the other: each one prepares the year twice
        void (async () => {
            for (const change of changes) {
                const effect = await rateEffect(change, profile).catch(() => null);
                if (cancelled) return;
                setEffects(current => ({ ...current, [change.id]: effect }));
            }
        })();
        return () => { cancelled = true; };
    }, [changes]); // eslint-disable-line react-hooks/exhaustive-deps -- the profile does not change on this page

    if (changes.length === 0) return null;
    return (
        <section aria-labelledby="rate-changes" className="space-y-3">
            <h2 id="rate-changes" className="text-lg font-semibold text-primary">{t('tax:rates.changes')}</h2>
            <div className="grid gap-3 lg:grid-cols-2">
                {changes.map(change => {
                    const param = paramOf(change);
                    return param && param.kind !== 'ratio' && <RateChangeCard key={change.id} change={change} param={param} effect={effects[change.id]} />;
                })}
            </div>
        </section>
    );
};

const RateList: React.FC<{ jurisdiction: JurisdictionId; taxYear: string }> = ({ jurisdiction, taxYear }) => {
    const { t, i18n } = useTranslation();
    useStoredRates();
    const [query, setQuery] = useState('');
    const [editing, setEditing] = useState<string | null>(null);
    const { currency } = getJurisdiction(jurisdiction);
    const resolved = resolveRegistryEntry(jurisdiction, taxYear);
    if (!resolved) return null;
    const { entry } = resolved;
    const params = listParams(entry.params);
    const followed = taxRateService.followed(jurisdiction);
    const sources = new Map(entry.sources.map(source => [source.id, source]));
    const wanted = query.trim().toLocaleLowerCase();

    const groups = new Map<string, Array<{ path: string; label: string; param: RegistryParam }>>();
    for (const { path, param } of params) {
        const group = t(`tax:rates.groups.${jurisdiction}.${path.split('.')[0]}`);
        const label = t(`tax:rates.labels.${jurisdiction}.${path}`);
        if (wanted && !`${group} ${label}`.toLocaleLowerCase().includes(wanted)) continue;
        groups.set(group, [...(groups.get(group) ?? []), { path, label, param }]);
    }

    return (
        <section aria-labelledby="rate-list" className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 id="rate-list" className="text-lg font-semibold text-primary">{t('tax:rates.list')}</h2>
                <label className="relative w-full sm:w-72">
                    <span className="sr-only">{t('tax:rates.search')}</span>
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-tertiary" aria-hidden="true" />
                    <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('tax:rates.search')} className={`${FIELD_CLASS} w-full pl-9`} />
                </label>
            </div>
            <p className="text-xs text-secondary leading-relaxed max-w-prose">{t('tax:rates.followedCount', { followed: params.filter(({ path }) => followed.has(path)).length, total: params.length })}</p>
            {resolved.carriedOver && <p className="text-xs text-warning">{t('tax:rates.carriedOver', { year: taxYear, known: entry.taxYear })}</p>}
            {groups.size === 0 && <p className="text-sm text-secondary">{t('tax:rates.none')}</p>}
            {[...groups].map(([group, rates]) => (
                <details key={`${group}:${wanted ? 'found' : ''}`} open={wanted !== ''} className="group rounded-2xl bg-card border border-subtle">
                    <summary className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl px-5 py-3 text-sm font-semibold text-primary focus:outline-hidden focus:ring-2 focus:ring-primary">
                        {group}<span className="text-xs font-normal text-tertiary tabular-nums">{rates.length}</span>
                    </summary>
                    <ul className="divide-y divide-subtle border-t border-subtle px-5">
                        {rates.map(({ path, label, param }) => {
                            const source = sources.get(param.sourceId);
                            return (
                                <li key={path} className="py-3 space-y-2">
                                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                                        <div className="min-w-0 space-y-1">
                                            <p className="text-sm text-primary">{label}</p>
                                            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-tertiary">
                                                {source && <OfficialLink href={source.sourceUrl}>{source.sourceName}</OfficialLink>}
                                                {source && <span>{t('tax:registry.verifiedOn', { date: formatLocalizedDay(source.lastVerifiedAt, i18n.language) })}</span>}
                                                {followed.has(path) && <span>{t('tax:rates.followed')}</span>}
                                            </p>
                                        </div>
                                        <div className="flex items-start gap-2">
                                            <span className="flex flex-col items-end text-sm font-medium tabular-nums text-primary">
                                                {rateText((key, params) => t(key, params ?? {}), i18n.language, currency, param).map(line => <span key={line}>{line}</span>)}
                                            </span>
                                            {param.kind !== 'ratio' && (
                                                <Button size="sm" variant="ghost" aria-label={t('tax:rates.correct', { name: label })} title={t('tax:rates.correct', { name: label })} onClick={() => setEditing(editing === path ? null : path)}>
                                                    <Pencil size={14} aria-hidden="true" />
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                    {editing === path && param.kind !== 'ratio' && <RateForm jurisdiction={jurisdiction} taxYear={taxYear} path={path} param={param} onDone={() => setEditing(null)} />}
                                </li>
                            );
                        })}
                    </ul>
                </details>
            ))}
        </section>
    );
};

export default TaxRates;
