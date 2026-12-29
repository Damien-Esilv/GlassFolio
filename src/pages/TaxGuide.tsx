/**
 * Tax guide (Epic E55 — TGLA-365): every subject of the chosen jurisdiction, with the year's figures from the
 * bundled registry, what the law says, how to declare, frequent mistakes, the forms, the deadlines and the levers that
 * go with it. The page reads the jurisdiction module: it never tests which country is shown.
 */
import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    AlertTriangle, ArrowRight, BookOpen, Building2, CalendarDays, ChevronLeft, ChevronRight, ExternalLink, FileText, Gem, Gift,
    HandCoins, Landmark, Lightbulb, Scale, Search, Shield, TrendingDown, Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRatesPrint } from '../hooks/useTaxRates';
import { TaxRegistryBadge } from '../components/tax/TaxRegistryBadge';
import { TaxYearPicker } from '../components/tax/TaxYearPicker';
import { useReportFormat } from '../components/tax/TaxReportView';
import { FIELD_CLASS } from '../components/tax/rental/fields';
import { GUIDE_CATEGORIES, type GuideCategory, type GuideTopic } from '../services/tax/engine/guide';
import { getJurisdiction, isJurisdictionId, listAvailableJurisdictions, type JurisdictionId } from '../services/tax/jurisdictions';
import { getRegistryInfo } from '../services/tax/registry/loadRegistry';
import { taxReportService } from '../services/tax/taxReportService';
import { formatLocalizedDay } from '../utils/date';

const CATEGORY_ICONS: Record<GuideCategory, React.FC<{ size?: number; className?: string }>> = {
    securities: Scale,
    wrappers: Shield,
    income: Wallet,
    crypto: HandCoins,
    losses: TrendingDown,
    property: Building2,
    movables: Gem,
    household: Gift,
    estate: Landmark,
    compliance: FileText,
    calendar: CalendarDays,
};

const today = (): string => new Date().toISOString().slice(0, 10);
const lines = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean);

const TaxGuide: React.FC = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();
    const [query, setQuery] = useState('');
    const [category, setCategory] = useState<GuideCategory | 'all'>('all');

    const resolved = taxReportService.resolveProfile(user?.preferences?.fiscalProfile);
    // The profile's country by default; the guide of another country can be read without changing the profile
    const asked = searchParams.get('country');
    const jurisdiction: JurisdictionId = isJurisdictionId(asked) ? asked : resolved?.jurisdiction ?? listAvailableJurisdictions()[0].id;
    const module = getJurisdiction(jurisdiction);
    const subdivisionId = resolved?.jurisdiction === jurisdiction ? resolved.subdivisionId ?? undefined : undefined;
    const years = module.taxYear.supported(today());
    const askedYear = searchParams.get('year');
    // The year to declare next: the last complete one
    const running = module.taxYear.containing(today());
    const defaultYear = [...years].reverse().find(year => year !== running) ?? years[years.length - 1];
    const taxYear = askedYear && years.includes(askedYear) ? askedYear : defaultYear;

    const rates = useRatesPrint();
    const topics = useMemo(() => (taxYear ? module.guide(taxYear) : []), [module, taxYear, rates]); // eslint-disable-line react-hooks/exhaustive-deps -- the topics quote the rates in force
    const { params: formatParams } = useReportFormat(module.currency, { wholeAmounts: true });
    const topicId = searchParams.get('topic');
    const active = topics.find(topic => topic.id === topicId) ?? null;

    const update = (changes: Record<string, string | null>): void => {
        const next = new URLSearchParams(searchParams);
        for (const [key, value] of Object.entries(changes)) {
            if (value === null) next.delete(key);
            else next.set(key, value);
        }
        setSearchParams(next, { replace: false });
    };

    const normalized = query.trim().toLocaleLowerCase();
    const visible = topics.filter(topic => {
        if (category !== 'all' && topic.category !== category) return false;
        if (!normalized) return true;
        const base = `tax:guideTopics.${topic.id}`;
        return `${t(`${base}.title`)} ${t(`${base}.summary`, formatParams(topic.params))}`.toLocaleLowerCase().includes(normalized);
    });
    const categories = GUIDE_CATEGORIES.filter(item => topics.some(topic => topic.category === item));
    const countries = listAvailableJurisdictions();
    const registry = taxYear ? getRegistryInfo(jurisdiction, taxYear) : undefined;

    return (
        <div className="space-y-6 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-subtle">
                <div className="space-y-1">
                    <h1 className="text-3xl font-bold text-primary">{t('tax:guide.title')}</h1>
                    <p className="text-sm text-secondary">{t(`tax:guide.subtitle.${jurisdiction}`)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {countries.length > 1 && (
                        <div className="flex gap-1 bg-subtle p-1 rounded-xl" role="group" aria-label={t('tax:guide.country')}>
                            {countries.map(item => (
                                <button
                                    key={item.id}
                                    type="button"
                                    aria-pressed={item.id === jurisdiction}
                                    onClick={() => update({ country: item.id, year: null, topic: null })}
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors focus:outline-hidden focus:ring-2 focus:ring-primary ${item.id === jurisdiction ? 'bg-card text-primary' : 'text-secondary hover:text-primary'}`}
                                >
                                    {t(item.labelKey)}
                                </button>
                            ))}
                        </div>
                    )}
                    {taxYear && <TaxYearPicker jurisdiction={jurisdiction} years={years} value={taxYear} onChange={year => update({ year })} />}
                </div>
            </div>

            {taxYear && <TaxRegistryBadge jurisdiction={jurisdiction} taxYear={taxYear} />}

            <div className="rounded-xl bg-warning/10 border border-warning/30 p-4 flex gap-3">
                <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs text-secondary leading-relaxed">{t(`tax:report.disclaimer.${jurisdiction}`)}</p>
            </div>

            {active && taxYear ? (
                <TopicDetail
                    topic={active}
                    jurisdiction={jurisdiction}
                    taxYear={taxYear}
                    subdivisionId={subdivisionId}
                    related={topics.filter(topic => topic.category === active.category && topic.id !== active.id)}
                    onOpen={id => update({ topic: id })}
                    onBack={() => update({ topic: null })}
                />
            ) : (
                <>
                    <div className="flex flex-col md:flex-row md:items-center gap-3">
                        <label className="relative w-full md:w-72 md:shrink-0">
                            <span className="sr-only">{t('tax:guide.searchPlaceholder')}</span>
                            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-tertiary" aria-hidden="true" />
                            <input
                                type="search"
                                value={query}
                                onChange={event => setQuery(event.target.value)}
                                placeholder={t('tax:guide.searchPlaceholder')}
                                className={`${FIELD_CLASS} w-full pl-9`}
                            />
                        </label>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('tax:guide.categoryFilter')}>
                            {(['all', ...categories] as const).map(item => (
                                <button
                                    key={item}
                                    type="button"
                                    aria-pressed={category === item}
                                    onClick={() => setCategory(item)}
                                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors focus:outline-hidden focus:ring-2 focus:ring-primary ${category === item ? 'bg-brand/10 border-brand/40 text-brand' : 'border-subtle text-secondary hover:text-primary'}`}
                                >
                                    {t(`tax:guide.categories.${item}`)}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                        {visible.map(topic => {
                            const Icon = CATEGORY_ICONS[topic.category];
                            return (
                                <button
                                    key={topic.id}
                                    type="button"
                                    onClick={() => update({ topic: topic.id })}
                                    className="text-left bg-card border border-subtle hover:border-strong rounded-2xl p-5 group transition-colors flex flex-col focus:outline-hidden focus:ring-2 focus:ring-primary"
                                >
                                    <span className="p-2.5 rounded-lg bg-subtle border border-subtle text-secondary group-hover:text-primary mb-4 w-fit transition-colors">
                                        <Icon size={18} />
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full bg-brand/10 text-brand text-xs font-medium w-fit">{t(`tax:guide.categories.${topic.category}`)}</span>
                                    <span className="text-sm font-bold text-primary mt-2 mb-1">{t(`tax:guideTopics.${topic.id}.title`)}</span>
                                    <span className="text-xs text-secondary leading-relaxed flex-1">{t(`tax:guideTopics.${topic.id}.summary`, formatParams(topic.params))}</span>
                                    <span className="flex items-center gap-1 mt-3 text-xs text-brand font-medium">
                                        {t('tax:guide.read')}
                                        <ChevronRight size={14} className="group-hover:translate-x-1 motion-reduce:group-hover:translate-x-0 transition-transform" aria-hidden="true" />
                                    </span>
                                </button>
                            );
                        })}
                        {visible.length === 0 && <p className="col-span-full text-center py-12 text-secondary text-sm">{t('tax:guide.noResult')}</p>}
                    </div>

                    {registry && registry.sources.length > 0 && (
                        <section className="bg-card border border-subtle rounded-2xl p-6 space-y-4">
                            <div className="flex items-center gap-2">
                                <BookOpen size={18} className="text-brand" aria-hidden="true" />
                                <h2 className="text-base font-bold text-primary">{t('tax:guide.sourcesTitle')}</h2>
                            </div>
                            <p className="text-xs text-secondary">{t('tax:guide.sourcesIntro')}</p>
                            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {registry.sources.map(source => (
                                    <li key={source.id}>
                                        <a
                                            href={source.sourceUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="flex items-start gap-3 rounded-xl bg-subtle border border-subtle hover:border-strong p-3 transition-colors group h-full"
                                        >
                                            <ExternalLink size={14} className="text-brand shrink-0 mt-0.5" aria-hidden="true" />
                                            <span className="min-w-0">
                                                <span className="block text-sm text-primary group-hover:text-brand transition-colors">{source.sourceName}</span>
                                                <span className="block text-xs text-tertiary">{source.officialReference}</span>
                                            </span>
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </>
            )}
        </div>
    );
};

interface TopicDetailProps {
    topic: GuideTopic;
    jurisdiction: JurisdictionId;
    taxYear: string;
    subdivisionId?: string;
    related: GuideTopic[];
    onOpen: (id: string) => void;
    onBack: () => void;
}

const TopicDetail: React.FC<TopicDetailProps> = ({ topic, jurisdiction, taxYear, subdivisionId, related, onOpen, onBack }) => {
    const { t, i18n } = useTranslation();
    const module = getJurisdiction(jurisdiction);
    const { params } = useReportFormat(module.currency, { wholeAmounts: true });
    const values = params(topic.params);
    const base = `tax:guideTopics.${topic.id}`;
    const Icon = CATEGORY_ICONS[topic.category];
    const forms = (topic.forms ?? []).map(id => module.forms.find(form => form.id === id)).filter(form => form !== undefined);
    const deadlines = topic.calendar ? module.calendar(taxYear, subdivisionId) : [];
    const longDate = (day: string): string => formatLocalizedDay(day, i18n.language, 'long');
    const now = today();

    return (
        <article className="space-y-6">
            <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-secondary hover:text-primary focus:outline-hidden focus:ring-2 focus:ring-primary rounded-lg">
                <ChevronLeft size={16} aria-hidden="true" />
                {t('tax:guide.backToTopics')}
            </button>

            <header className="flex items-start gap-4">
                <span className="p-3 rounded-xl bg-brand/10 text-brand shrink-0"><Icon size={18} /></span>
                <div className="space-y-1">
                    <span className="text-xs font-medium text-brand">{t(`tax:guide.categories.${topic.category}`)}</span>
                    <h2 className="text-2xl font-bold text-primary">{t(`${base}.title`)}</h2>
                    <p className="text-sm text-secondary leading-relaxed max-w-3xl">{t(`${base}.summary`, values)}</p>
                </div>
            </header>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                <div className="xl:col-span-2 space-y-6">
                    <section className="bg-card border border-subtle rounded-2xl p-6 space-y-3">
                        <h3 className="text-sm font-semibold text-primary">{t('tax:guide.sections.rules')}</h3>
                        <ul className="space-y-2.5">
                            {lines(t(`${base}.rules`, values)).map(line => (
                                <li key={line} className="flex gap-2 text-sm text-secondary leading-relaxed">
                                    <ChevronRight size={14} className="text-brand shrink-0 mt-1" aria-hidden="true" />
                                    <span>{line}</span>
                                </li>
                            ))}
                        </ul>
                        {(topic.notes ?? []).map(note => (
                            <p key={note} className="rounded-lg bg-warning/10 border border-warning/30 p-3 text-xs text-secondary leading-relaxed">{t(`${base}.notes.${note}`, values)}</p>
                        ))}
                    </section>

                    {topic.example && (
                        <section className="bg-card border border-subtle rounded-2xl p-6 space-y-3">
                            <h3 className="text-sm font-semibold text-primary">{t('tax:guide.sections.example')}</h3>
                            <div className="rounded-xl bg-subtle p-4 space-y-1.5 text-sm text-secondary tabular-nums">
                                {lines(t(`${base}.example`, values)).map(line => <p key={line}>{line}</p>)}
                            </div>
                        </section>
                    )}

                    <section className="bg-card border border-subtle rounded-2xl p-6 space-y-3">
                        <h3 className="text-sm font-semibold text-primary">{t('tax:guide.sections.declare')}</h3>
                        <ol className="space-y-2.5">
                            {lines(t(`${base}.declare`, values)).map((line, index) => (
                                <li key={line} className="flex gap-3 text-sm text-secondary leading-relaxed">
                                    <span className="w-5 h-5 rounded-full bg-brand/10 text-brand text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">{index + 1}</span>
                                    <span>{line}</span>
                                </li>
                            ))}
                        </ol>
                    </section>

                    {deadlines.length > 0 && (
                        <section className="bg-card border border-subtle rounded-2xl p-6 space-y-3">
                            <h3 className="text-sm font-semibold text-primary">{t('tax:guide.sections.calendar', { year: taxYear })}</h3>
                            {!subdivisionId && module.subdivision?.affects.includes('calendar') && (
                                <p className="text-xs text-secondary">{t('tax:guide.calendarNoSubdivision')}</p>
                            )}
                            <ol className="divide-y divide-subtle">
                                {deadlines.map(deadline => (
                                    <li key={deadline.id} className={`flex items-center justify-between gap-4 py-2.5 text-sm ${deadline.date < now ? 'text-tertiary' : 'text-primary'}`}>
                                        <span>{t(deadline.labelKey)}</span>
                                        <time dateTime={deadline.date} className="tabular-nums shrink-0">{longDate(deadline.date)}</time>
                                    </li>
                                ))}
                            </ol>
                        </section>
                    )}

                    {topic.pitfalls && (
                        <section className="rounded-2xl border border-warning/30 bg-warning/5 p-6 space-y-3">
                            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                                <AlertTriangle size={16} className="text-warning" aria-hidden="true" />
                                {t('tax:guide.sections.pitfalls')}
                            </h3>
                            <ul className="space-y-2">
                                {lines(t(`${base}.pitfalls`, values)).map(line => (
                                    <li key={line} className="text-sm text-secondary leading-relaxed">{line}</li>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>

                <aside className="space-y-4">
                    {forms.length > 0 && (
                        <section className="bg-card border border-subtle rounded-2xl p-5 space-y-3">
                            <h3 className="text-sm font-semibold text-primary">{t('tax:guide.sections.forms')}</h3>
                            <ul className="space-y-2">
                                {forms.map(form => (
                                    <li key={form.id}>
                                        <a href={form.officialUrl} target="_blank" rel="noopener noreferrer" className="flex items-start gap-2 text-sm text-primary hover:text-brand transition-colors">
                                            <FileText size={14} className="text-brand shrink-0 mt-0.5" aria-hidden="true" />
                                            <span>{t(form.titleKey)}</span>
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}

                    {(topic.levers ?? []).length > 0 && (
                        <section className="bg-card border border-subtle rounded-2xl p-5 space-y-3">
                            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                                <Lightbulb size={16} className="text-brand" aria-hidden="true" />
                                {t('tax:guide.sections.levers')}
                            </h3>
                            <ul className="space-y-1.5">
                                {(topic.levers ?? []).map(id => <li key={id} className="text-sm text-secondary">{t(`tax:levers.${id}.title`, values)}</li>)}
                            </ul>
                            <Link to="/tax/optimization" className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                                {t('tax:guide.openOptimization')}
                                <ArrowRight size={14} aria-hidden="true" />
                            </Link>
                        </section>
                    )}

                    {(topic.legalRef || topic.officialUrl) && (
                        <section className="bg-card border border-subtle rounded-2xl p-5 space-y-2 text-xs">
                            <h3 className="text-sm font-semibold text-primary">{t('tax:guide.sections.legal')}</h3>
                            {topic.legalRef && <p className="text-secondary">{topic.legalRef}</p>}
                            {topic.officialUrl && (
                                <a href={topic.officialUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand hover:underline">
                                    <ExternalLink size={14} aria-hidden="true" />
                                    {t('tax:guide.officialSource')}
                                </a>
                            )}
                        </section>
                    )}

                    {related.length > 0 && (
                        <section className="bg-card border border-subtle rounded-2xl p-5 space-y-2">
                            <h3 className="text-sm font-semibold text-primary">{t('tax:guide.sections.related')}</h3>
                            <ul className="space-y-1">
                                {related.map(item => (
                                    <li key={item.id}>
                                        <button type="button" onClick={() => onOpen(item.id)} className="text-left text-sm text-brand hover:underline">
                                            {t(`tax:guideTopics.${item.id}.title`)}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </aside>
            </div>
        </article>
    );
};

export default TaxGuide;
