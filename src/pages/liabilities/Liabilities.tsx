/**
 * Loans page (Epic E09 — TGLA-036, TGLA-289, TGLA-291): net worth, debt curve and ratio, the loans, and for one loan
 * its schedule, its dated changes and an early repayment simulator.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Landmark, Plus, Trash2, X } from 'lucide-react';
import './liabilitiesI18n';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { THEME_INTENT } from '../../constants/themeTokens';
import { formatCurrency } from '../../utils/currency';
import {
    debtCurve,
    debtRatio,
    liabilityService,
    simulateEarlyRepayment,
    type EarlyRepaymentSimulation,
    type LiabilityError,
    type LiabilityInput,
    type LiabilityOverview,
    type NetWorthSummary,
} from '../../services/liabilities/liabilityService';
import { buildSchedule, paymentDate } from '../../services/liabilities/amortization';
import { cashflowService } from '../../services/cashflow/cashflowService';
import type { PaymentStatus } from '../../services/liabilities/cashflowLink';
import type { RecurringSeries } from '../../types/cashflow';
import { renegotiationAdvice } from '../../services/liabilities/rateWatch';
import { LIABILITY_KINDS, type EarlyRepaymentMode, type Liability, type LiabilityKind, type MarketRate } from '../../types/liabilities';

const card = 'rounded-2xl bg-card p-6 shadow-lg border border-border';
const field = 'w-full rounded-lg px-3 py-2 text-sm bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';
const label = 'block text-xs font-semibold text-secondary mb-1';
const primaryButton = 'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold bg-primary text-white hover:opacity-90 disabled:opacity-50';
const ghostButton = 'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm border border-subtle text-secondary hover:text-primary hover:bg-subtle';
const today = (): string => new Date().toISOString().slice(0, 10);
const MODES: EarlyRepaymentMode[] = ['reduce_duration', 'reduce_payment', 'full'];

interface FormState {
    name: string; kind: LiabilityKind; principal: string; rate: string; startDate: string; duration: string; deferral: string;
    currency: string; share: string; insurance: string; fees: string; lender: string; linked: string; account: string;
}

const emptyForm = (currency: string): FormState => ({
    name: '', kind: 'amortizing', principal: '', rate: '', startDate: today(), duration: '240', deferral: '',
    currency, share: '100', insurance: '', fees: '', lender: '', linked: '', account: '',
});

const num = (value: string): number => Number(value.replace(',', '.'));

function toInput(form: FormState): LiabilityInput {
    const insurance = num(form.insurance);
    const fees = num(form.fees);
    const deferral = Math.round(num(form.deferral));
    return {
        name: form.name,
        kind: form.kind,
        principal: num(form.principal),
        annualRate: num(form.rate),
        startDate: form.startDate,
        durationMonths: Math.round(num(form.duration)),
        currency: form.currency,
        share: num(form.share) / 100,
        ...(deferral > 0 ? { deferralMonths: deferral, deferralType: 'partial' as const } : {}),
        ...(insurance > 0 ? { insurance: { mode: 'initial' as const, annualRate: insurance } } : {}),
        ...(fees > 0 ? { fees } : {}),
        ...(form.lender.trim() ? { lender: form.lender.trim() } : {}),
        ...(form.linked ? { linkedInstrumentId: form.linked } : {}),
        ...(form.account ? { paymentAccountId: form.account } : {}),
    };
}

const Kpi: React.FC<{ title: string; value: string; tone?: string; hint?: string }> = ({ title, value, tone = 'text-primary', hint }) => (
    <div className="rounded-xl bg-subtle border border-subtle px-4 py-3 space-y-1" title={hint}>
        <p className="text-[11px] font-bold uppercase tracking-wider text-tertiary">{title}</p>
        <p className={`text-xl font-bold tabular-nums ${tone}`}>{value}</p>
    </div>
);

const Liabilities: React.FC = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const { positions } = useData();
    const baseCurrency = user?.preferences?.currency || 'EUR';
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const money = useCallback((value: number, currency: string = baseCurrency): string => formatCurrency(value, currency, locale, { maximumFractionDigits: 0 }), [baseCurrency, locale]);
    const money2 = useCallback((value: number, currency: string): string => formatCurrency(value, currency, locale), [locale]);
    const date = useCallback((day: string): string => new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`)), [locale]);

    const [overviews, setOverviews] = useState<LiabilityOverview[]>([]);
    const [netWorth, setNetWorth] = useState<NetWorthSummary | null>(null);
    const [income, setIncome] = useState('');
    const [form, setForm] = useState<FormState | null>(null);
    const [formError, setFormError] = useState<LiabilityError | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [suggestions, setSuggestions] = useState<RecurringSeries[]>([]);
    const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
    const [market, setMarket] = useState<MarketRate | null>(null);
    const [manualRate, setManualRate] = useState('');

    const reload = useCallback(async (): Promise<void> => {
        const [list, worth] = await Promise.all([liabilityService.list(), liabilityService.getNetWorth(baseCurrency)]);
        setOverviews(list);
        setNetWorth(worth);
        setSuggestions(await liabilityService.listSuggestions(baseCurrency));
    }, [baseCurrency]);

    useEffect(() => {
        void reload();
        void liabilityService.getMonthlyIncome().then(value => setIncome(value ? String(value) : ''));
        void liabilityService.getMarketRate().then(setMarket);
        void cashflowService.listCashAccounts().then(list => setAccounts(list.map(item => ({ id: item.id, name: item.instituteName ? `${item.instituteName} · ${item.name}` : item.name }))));
    }, [reload]);

    const ratio = useMemo(() => debtRatio(overviews, num(income)), [overviews, income]);
    const monthlyTotal = useMemo(() => overviews.reduce((sum, item) => sum + item.monthlyPayment * item.liability.share, 0), [overviews]);
    const curve = useMemo(() => {
        const loans = overviews.map(item => item.liability);
        if (!loans.length) return [];
        const start = loans.map(item => item.startDate).sort()[0];
        const months = Math.max(...loans.map(item => buildSchedule(item).rows.length));
        return debtCurve(loans, start, Math.min(600, months));
    }, [overviews]);
    const instruments = useMemo(() => {
        const seen = new Map<string, string>();
        for (const position of positions) if (position.instrumentId && !seen.has(position.instrumentId)) seen.set(position.instrumentId, position.instrument || position.symbol);
        return [...seen.entries()];
    }, [positions]);
    const selected = overviews.find(item => item.liability.id === selectedId) ?? null;

    const save = async (): Promise<void> => {
        if (!form) return;
        const result = await liabilityService.create(toInput(form));
        if (result.success === false) { setFormError(result.error); return; }
        setForm(null);
        setFormError(null);
        setSelectedId(result.value.id);
        await reload();
    };

    const createFrom = (series: RecurringSeries): void => {
        setForm({ ...emptyForm(baseCurrency), name: series.label, lender: series.label, startDate: paymentDate(series.firstDate, -1) });
        setFormError(null);
    };

    const dismiss = async (series: RecurringSeries): Promise<void> => {
        await liabilityService.dismissSuggestion(series.key);
        setSuggestions(current => current.filter(item => item.key !== series.key));
    };

    const saveIncome = (value: string): void => {
        setIncome(value);
        const parsed = num(value);
        void liabilityService.setMonthlyIncome(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
    };

    const setField = (key: keyof FormState) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>): void => {
        setForm(current => (current ? { ...current, [key]: event.target.value } : current));
    };

    return (
        <div className="space-y-6" data-testid="liabilities-page">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold text-primary flex items-center gap-2"><Landmark size={24} />{t('liabilities:title')}</h1>
                    <p className="text-sm text-secondary">{t('liabilities:subtitle')}</p>
                </div>
                <button type="button" className={primaryButton} onClick={() => { setForm(emptyForm(baseCurrency)); setFormError(null); }}>
                    <Plus size={16} />{t('liabilities:add')}
                </button>
            </header>

            {netWorth && (
                <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                    <Kpi title={t('liabilities:kpi.assets')} value={money(netWorth.totalAssets)} />
                    <Kpi title={t('liabilities:kpi.debt')} value={money(netWorth.totalLiabilities)} tone={THEME_INTENT.negative.text} />
                    <Kpi title={t('liabilities:kpi.netWorth')} value={money(netWorth.netWorth)} tone={netWorth.netWorth >= 0 ? THEME_INTENT.positive.text : THEME_INTENT.negative.text} />
                    <Kpi title={t('liabilities:kpi.monthly')} value={money(monthlyTotal)} />
                    <div className="rounded-xl bg-subtle border border-subtle px-4 py-3 space-y-1" title={t('liabilities:kpi.debtRatioHint')}>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-tertiary">{t('liabilities:kpi.debtRatio')}</p>
                        <p className={`text-xl font-bold tabular-nums ${ratio !== null && ratio > 35 ? THEME_INTENT.warning.text : 'text-primary'}`} data-testid="debt-ratio">{ratio === null ? '—' : `${ratio} %`}</p>
                        <label className="block text-[11px] text-tertiary">
                            {t('liabilities:income')}
                            <input className={`${field} mt-1 py-1`} inputMode="decimal" value={income} onChange={event => saveIncome(event.target.value)} aria-label={t('liabilities:income')} />
                        </label>
                    </div>
                </section>
            )}

            {overviews.length > 0 && (
                <section className={`${card} flex flex-wrap items-end gap-4`} data-testid="rate-watch">
                    <div className="flex-1 min-w-[12rem]">
                        <h2 className="text-sm font-bold text-primary">{t('liabilities:rates.title')}</h2>
                        <p className="text-xs text-tertiary">{t('liabilities:rates.market')}</p>
                        <p className="text-xl font-bold tabular-nums text-primary">{market ? `${market.value.toFixed(2)} %` : '—'}</p>
                        <p className="text-xs text-tertiary">{market ? t(market.source === 'ecb' ? 'liabilities:rates.sourceEcb' : 'liabilities:rates.sourceManual', { period: market.period }) : t('liabilities:rates.none')}</p>
                    </div>
                    <button type="button" className={ghostButton} onClick={() => void liabilityService.getMarketRate(true).then(setMarket)}>{t('liabilities:rates.refresh')}</button>
                    <label><span className={label}>{t('liabilities:rates.manual')}</span><input className={field} inputMode="decimal" value={manualRate} onChange={event => setManualRate(event.target.value)} /></label>
                    <button type="button" className={ghostButton} onClick={() => void liabilityService.setManualMarketRate(num(manualRate)).then(value => { if (value) setMarket(value); })}>{t('liabilities:rates.apply')}</button>
                    <p className="w-full text-xs text-tertiary">{t('liabilities:rates.rule')}</p>
                </section>
            )}

            {suggestions.length > 0 && (
                <section className={`${card} space-y-3`} data-testid="loan-suggestions">
                    <div>
                        <h2 className="text-sm font-bold text-primary">{t('liabilities:suggestions.title')}</h2>
                        <p className="text-xs text-tertiary">{t('liabilities:suggestions.hint')}</p>
                    </div>
                    <ul className="space-y-2">
                        {suggestions.map(series => (
                            <li key={series.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle px-3 py-2 text-sm">
                                <span>
                                    <span className="font-semibold text-primary">{series.label}</span>
                                    <span className="block text-xs text-tertiary">{t('liabilities:suggestions.amount', { amount: money2(series.averageAmount, baseCurrency), date: date(series.firstDate) })}</span>
                                </span>
                                <span className="flex gap-2">
                                    <button type="button" className={primaryButton} onClick={() => createFrom(series)}>{t('liabilities:suggestions.create')}</button>
                                    <button type="button" className={ghostButton} onClick={() => void dismiss(series)}>{t('liabilities:suggestions.dismiss')}</button>
                                </span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {form && (
                <section className={card} aria-label={t('liabilities:add')}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <label><span className={label}>{t('liabilities:form.name')}</span><input className={field} value={form.name} onChange={setField('name')} /></label>
                        <label><span className={label}>{t('liabilities:form.kind')}</span>
                            <select className={field} value={form.kind} onChange={setField('kind')}>
                                {LIABILITY_KINDS.map(kind => <option key={kind} value={kind}>{t(`liabilities:kinds.${kind}`)}</option>)}
                            </select>
                        </label>
                        <label><span className={label}>{t('liabilities:form.principal')}</span><input className={field} inputMode="decimal" value={form.principal} onChange={setField('principal')} /></label>
                        <label><span className={label}>{t('liabilities:form.rate')}</span><input className={field} inputMode="decimal" value={form.rate} onChange={setField('rate')} /></label>
                        <label><span className={label}>{t('liabilities:form.startDate')}</span><input className={field} type="date" value={form.startDate} onChange={setField('startDate')} /></label>
                        <label><span className={label}>{t('liabilities:form.duration')}</span><input className={field} inputMode="numeric" value={form.duration} onChange={setField('duration')} /></label>
                        <label><span className={label}>{t('liabilities:form.deferral')}</span><input className={field} inputMode="numeric" value={form.deferral} onChange={setField('deferral')} /></label>
                        <label><span className={label}>{t('liabilities:form.currency')}</span><input className={field} value={form.currency} maxLength={3} onChange={setField('currency')} /></label>
                        <label><span className={label}>{t('liabilities:form.share')}</span><input className={field} inputMode="decimal" value={form.share} onChange={setField('share')} /></label>
                        <label><span className={label}>{t('liabilities:form.insurance')}</span><input className={field} inputMode="decimal" value={form.insurance} onChange={setField('insurance')} /></label>
                        <label><span className={label}>{t('liabilities:form.fees')}</span><input className={field} inputMode="decimal" value={form.fees} onChange={setField('fees')} /></label>
                        <label><span className={label}>{t('liabilities:form.lender')}</span><input className={field} value={form.lender} onChange={setField('lender')} /></label>
                        <label className="sm:col-span-2"><span className={label}>{t('liabilities:form.linked')}</span>
                            <select className={field} value={form.linked} onChange={setField('linked')}>
                                <option value="">{t('liabilities:form.none')}</option>
                                {instruments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                            </select>
                        </label>
                        <label className="sm:col-span-2"><span className={label}>{t('liabilities:form.account')}</span>
                            <select className={field} value={form.account} onChange={setField('account')}>
                                <option value="">{t('liabilities:form.none')}</option>
                                {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                            </select>
                        </label>
                    </div>
                    {formError && <p role="alert" className={`mt-3 text-sm ${THEME_INTENT.negative.text}`}>{t(`liabilities:errors.${formError}`)}</p>}
                    <div className="mt-4 flex gap-2">
                        <button type="button" className={primaryButton} onClick={() => void save()}>{t('liabilities:form.save')}</button>
                        <button type="button" className={ghostButton} onClick={() => setForm(null)}>{t('liabilities:form.cancel')}</button>
                    </div>
                </section>
            )}

            {overviews.length === 0 ? (
                <p className={`${card} text-sm text-secondary`}>{t('liabilities:empty')}</p>
            ) : (
                <>
                    <section className={card}>
                        <h2 className="text-sm font-bold text-primary mb-3">{t('liabilities:curve')}</h2>
                        <div className="h-56">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={curve}>
                                    <XAxis dataKey="date" tickFormatter={(value: string) => value.slice(0, 4)} minTickGap={40} stroke={THEME_INTENT.neutral.cssVar} fontSize={11} />
                                    <YAxis tickFormatter={(value: number) => money(value)} width={90} stroke={THEME_INTENT.neutral.cssVar} fontSize={11} />
                                    <Tooltip formatter={(value: number) => money(value)} labelFormatter={(value: string) => date(value)} />
                                    <Area type="monotone" dataKey="debt" stroke={THEME_INTENT.negative.cssVar} fill={THEME_INTENT.negative.cssVar} fillOpacity={0.15} isAnimationActive={false} />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    </section>

                    <section className={`${card} overflow-x-auto`}>
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-[11px] uppercase tracking-wider text-tertiary">
                                    <th className="py-2 pr-4">{t('liabilities:form.name')}</th>
                                    <th className="py-2 pr-4 text-right">{t('liabilities:list.remaining')}</th>
                                    <th className="py-2 pr-4 text-right">{t('liabilities:list.monthly')}</th>
                                    <th className="py-2 pr-4 text-right">{t('liabilities:list.apr')}</th>
                                    <th className="py-2 pr-4 text-right">{t('liabilities:list.cost')}</th>
                                    <th className="py-2 text-right">{t('liabilities:list.end')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {overviews.map(item => (
                                    <tr key={item.liability.id} className={`border-t border-subtle cursor-pointer hover:bg-subtle ${selectedId === item.liability.id ? 'bg-subtle' : ''}`} onClick={() => setSelectedId(item.liability.id)}>
                                        <td className="py-2 pr-4">
                                            <button type="button" className="text-left font-semibold text-primary" onClick={() => setSelectedId(item.liability.id)}>{item.liability.name}</button>
                                            <span className="block text-xs text-tertiary">{t(`liabilities:kinds.${item.liability.kind}`)}{item.liability.share < 1 ? ` · ${t('liabilities:list.share')} ${Math.round(item.liability.share * 100)} %` : ''}</span>
                                        </td>
                                        <td className="py-2 pr-4 text-right tabular-nums">{money(item.remaining, item.liability.currency)}</td>
                                        <td className="py-2 pr-4 text-right tabular-nums">{money2(item.monthlyPayment, item.liability.currency)}</td>
                                        <td className="py-2 pr-4 text-right tabular-nums">{item.apr === null ? '—' : `${item.apr.toFixed(2)} %`}</td>
                                        <td className="py-2 pr-4 text-right tabular-nums">{money(item.totalCost, item.liability.currency)}</td>
                                        <td className="py-2 text-right tabular-nums">{date(item.endDate)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </section>
                </>
            )}

            {selected && (
                <LoanDetail
                    key={selected.liability.id}
                    loan={selected.liability}
                    market={market}
                    money2={money2}
                    date={date}
                    onClose={() => setSelectedId(null)}
                    onChanged={reload}
                />
            )}
        </div>
    );
};

interface DetailProps {
    loan: Liability;
    market: MarketRate | null;
    money2: (value: number, currency: string) => string;
    date: (day: string) => string;
    onClose: () => void;
    onChanged: () => Promise<void>;
}

type EventKind = 'rate' | 'early_repayment' | 'insurance';

const LoanDetail: React.FC<DetailProps> = ({ loan, market, money2, date, onClose, onChanged }) => {
    const { t } = useTranslation();
    const [showAll, setShowAll] = useState(false);
    const [eventKind, setEventKind] = useState<EventKind>('rate');
    const [eventDate, setEventDate] = useState(today());
    const [eventValue, setEventValue] = useState('');
    const [eventMode, setEventMode] = useState<EarlyRepaymentMode>('reduce_duration');
    const [eventError, setEventError] = useState<LiabilityError | null>(null);
    const [simAmount, setSimAmount] = useState('');
    const [simDate, setSimDate] = useState(today());
    const [simMode, setSimMode] = useState<EarlyRepaymentMode>('reduce_duration');
    const [simulation, setSimulation] = useState<EarlyRepaymentSimulation | null>(null);

    const schedule = useMemo(() => buildSchedule(loan), [loan]);
    const [statuses, setStatuses] = useState<Map<number, PaymentStatus>>(new Map());
    useEffect(() => {
        let alive = true;
        void liabilityService.getPaymentStatus(loan.id).then(result => { if (alive) setStatuses(result); });
        return () => { alive = false; };
    }, [loan]);
    const rows = useMemo(() => {
        if (showAll) return schedule.rows;
        const now = today();
        const lastPast = schedule.rows.filter(row => row.date < now).slice(-3);
        return [...lastPast, ...schedule.rows.filter(row => row.date >= now).slice(0, 12)];
    }, [schedule, showAll]);
    const c = loan.currency;
    const advice = useMemo(() => (market ? renegotiationAdvice(loan, market, today()) : null), [loan, market]);

    const addEvent = async (): Promise<void> => {
        const value = num(eventValue);
        const event = eventKind === 'rate'
            ? { date: eventDate, type: 'rate' as const, annualRate: value }
            : eventKind === 'insurance'
                ? { date: eventDate, type: 'insurance' as const, insurance: value > 0 ? { mode: 'initial' as const, annualRate: value } : null }
                : { date: eventDate, type: 'early_repayment' as const, amount: eventMode === 'full' ? 0 : value, mode: eventMode };
        const result = await liabilityService.addEvent(loan.id, event);
        if (result.success === false) { setEventError(result.error); return; }
        setEventError(null);
        setEventValue('');
        await onChanged();
    };

    const removeEvent = async (eventId: string): Promise<void> => {
        await liabilityService.removeEvent(loan.id, eventId);
        await onChanged();
    };

    const removeLoan = async (): Promise<void> => {
        if (!window.confirm(t('liabilities:detail.deleteConfirm'))) return;
        await liabilityService.remove(loan.id);
        onClose();
        await onChanged();
    };

    const simulate = (): void => {
        const amount = num(simAmount);
        if (simMode !== 'full' && !(amount > 0)) return;
        setSimulation(simulateEarlyRepayment(loan, amount, simDate, simMode));
    };

    const eventLabel = (event: Liability['events'][number]): string => {
        if (event.type === 'rate') return `${t('liabilities:events.rate')} · ${event.annualRate} %`;
        if (event.type === 'insurance') return `${t('liabilities:events.insurance')} · ${event.insurance?.annualRate ?? 0} %`;
        return `${t('liabilities:events.early_repayment')} · ${event.mode === 'full' ? t('liabilities:events.modes.full') : `${money2(event.amount, c)} · ${t(`liabilities:events.modes.${event.mode}`)}`}`;
    };

    return (
        <section className={`${card} space-y-6`} aria-label={loan.name} data-testid="liability-detail">
            <header className="flex items-start justify-between gap-4">
                <div>
                    <h2 className="text-lg font-bold text-primary">{loan.name}</h2>
                    <p className="text-xs text-tertiary">{t('liabilities:detail.totals', { interest: money2(schedule.totalInterest, c), insurance: money2(schedule.totalInsurance, c), penalties: money2(schedule.totalPenalties, c) })}</p>
                </div>
                <div className="flex gap-2">
                    <button type="button" className={ghostButton} onClick={() => void removeLoan()}><Trash2 size={16} />{t('liabilities:detail.delete')}</button>
                    <button type="button" className={ghostButton} onClick={onClose} aria-label={t('liabilities:detail.close')}><X size={16} /></button>
                </div>
            </header>

            {advice && (
                <p className={`rounded-lg px-3 py-2 text-sm ${advice.worthwhile ? `${THEME_INTENT.positive.bgSubtle} ${THEME_INTENT.positive.text}` : 'bg-subtle text-secondary'}`} data-testid="renegotiation">
                    <span className="font-semibold">{t('liabilities:rates.advice')} · </span>
                    {advice.worthwhile
                        ? t('liabilities:rates.worthwhile', { gain: money2(advice.netGain, c), costs: money2(advice.penalty + advice.estimatedCosts, c) })
                        : t('liabilities:rates.notWorthwhile', { gap: advice.gap.toFixed(2), gain: money2(advice.netGain, c) })}
                </p>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-3">
                    <h3 className="text-sm font-bold text-primary">{t('liabilities:events.title')}</h3>
                    <p className="text-xs text-tertiary">{t('liabilities:events.hint')}</p>
                    {loan.events.length === 0 ? <p className="text-sm text-secondary">{t('liabilities:events.none')}</p> : (
                        <ul className="space-y-1">
                            {[...loan.events].sort((a, b) => a.date.localeCompare(b.date)).map(event => (
                                <li key={event.id} className="flex items-center justify-between rounded-lg bg-subtle px-3 py-2 text-sm">
                                    <span><span className="tabular-nums text-tertiary mr-2">{date(event.date)}</span>{eventLabel(event)}</span>
                                    <button type="button" className="text-secondary hover:text-primary" onClick={() => void removeEvent(event.id)} aria-label={t('liabilities:events.remove')}><X size={14} /></button>
                                </li>
                            ))}
                        </ul>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                        <label><span className={label}>{t('liabilities:events.type')}</span>
                            <select className={field} value={eventKind} onChange={event => setEventKind(event.target.value as EventKind)}>
                                <option value="rate">{t('liabilities:events.rate')}</option>
                                <option value="early_repayment">{t('liabilities:events.early_repayment')}</option>
                                <option value="insurance">{t('liabilities:events.insurance')}</option>
                            </select>
                        </label>
                        <label><span className={label}>{t('liabilities:events.date')}</span><input className={field} type="date" value={eventDate} onChange={event => setEventDate(event.target.value)} /></label>
                        {!(eventKind === 'early_repayment' && eventMode === 'full') && (
                            <label><span className={label}>{eventKind === 'early_repayment' ? t('liabilities:events.amount') : t('liabilities:events.value')}</span><input className={field} inputMode="decimal" value={eventValue} onChange={event => setEventValue(event.target.value)} /></label>
                        )}
                        {eventKind === 'early_repayment' && (
                            <label><span className={label}>{t('liabilities:events.mode')}</span>
                                <select className={field} value={eventMode} onChange={event => setEventMode(event.target.value as EarlyRepaymentMode)}>
                                    {MODES.map(mode => <option key={mode} value={mode}>{t(`liabilities:events.modes.${mode}`)}</option>)}
                                </select>
                            </label>
                        )}
                    </div>
                    {eventError && <p role="alert" className={`text-sm ${THEME_INTENT.negative.text}`}>{t(`liabilities:errors.${eventError}`)}</p>}
                    <button type="button" className={primaryButton} onClick={() => void addEvent()}>{t('liabilities:events.add')}</button>
                </div>

                <div className="space-y-3">
                    <h3 className="text-sm font-bold text-primary">{t('liabilities:simulator.title')}</h3>
                    <div className="grid grid-cols-3 gap-3">
                        <label><span className={label}>{t('liabilities:events.amount')}</span><input className={field} inputMode="decimal" value={simAmount} onChange={event => setSimAmount(event.target.value)} disabled={simMode === 'full'} /></label>
                        <label><span className={label}>{t('liabilities:events.date')}</span><input className={field} type="date" value={simDate} onChange={event => setSimDate(event.target.value)} /></label>
                        <label><span className={label}>{t('liabilities:events.mode')}</span>
                            <select className={field} value={simMode} onChange={event => setSimMode(event.target.value as EarlyRepaymentMode)}>
                                {MODES.map(mode => <option key={mode} value={mode}>{t(`liabilities:events.modes.${mode}`)}</option>)}
                            </select>
                        </label>
                    </div>
                    <button type="button" className={ghostButton} onClick={simulate}>{t('liabilities:simulator.run')}</button>
                    {simulation && (
                        <dl className="grid grid-cols-2 gap-2 text-sm" data-testid="simulation">
                            <dt className="text-secondary">{t('liabilities:simulator.penalty')}</dt><dd className="text-right tabular-nums">{money2(simulation.penalty, c)}</dd>
                            <dt className="text-secondary">{t('liabilities:simulator.interestSaved')}</dt><dd className={`text-right tabular-nums ${THEME_INTENT.positive.text}`}>{money2(simulation.interestSaved, c)}</dd>
                            <dt className="text-secondary">{t('liabilities:simulator.netGain')}</dt><dd className={`text-right tabular-nums font-bold ${simulation.netGain >= 0 ? THEME_INTENT.positive.text : THEME_INTENT.negative.text}`}>{money2(simulation.netGain, c)}</dd>
                            <dt className="text-secondary">{t('liabilities:simulator.payment')}</dt><dd className="text-right tabular-nums">{t('liabilities:simulator.arrow', { before: money2(simulation.paymentBefore, c), after: money2(simulation.paymentAfter, c) })}</dd>
                            <dt className="text-secondary">{t('liabilities:simulator.end')}</dt><dd className="text-right tabular-nums">{t('liabilities:simulator.arrow', { before: date(simulation.endDateBefore), after: date(simulation.endDateAfter) })}</dd>
                        </dl>
                    )}
                </div>
            </div>

            <div className="space-y-3">
                <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-primary">{t('liabilities:detail.schedule')}</h3>
                    <button type="button" className={ghostButton} onClick={() => setShowAll(value => !value)}>{showAll ? t('liabilities:detail.showNext') : t('liabilities:detail.showAll')}</button>
                </div>
                <div className="overflow-x-auto max-h-96 overflow-y-auto" tabIndex={0} role="region" aria-label={t('liabilities:detail.schedule')}>
                    <table className="w-full text-sm" data-testid="schedule">
                        <thead>
                            <tr className="text-left text-[11px] uppercase tracking-wider text-tertiary">
                                <th className="py-2 pr-4">{t('liabilities:detail.date')}</th>
                                <th className="py-2 pr-4 text-right">{t('liabilities:detail.payment')}</th>
                                <th className="py-2 pr-4 text-right">{t('liabilities:detail.interest')}</th>
                                <th className="py-2 pr-4 text-right">{t('liabilities:detail.principal')}</th>
                                <th className="py-2 pr-4 text-right">{t('liabilities:detail.insurance')}</th>
                                <th className="py-2 pr-4 text-right">{t('liabilities:detail.remaining')}</th>
                                <th className="py-2 text-right">{t('liabilities:detail.status')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr key={row.index} className="border-t border-subtle tabular-nums">
                                    <td className="py-1.5 pr-4">{date(row.date)}</td>
                                    <td className="py-1.5 pr-4 text-right">{money2(row.payment, c)}</td>
                                    <td className="py-1.5 pr-4 text-right">{money2(row.interest, c)}</td>
                                    <td className="py-1.5 pr-4 text-right">{money2(row.principal, c)}</td>
                                    <td className="py-1.5 pr-4 text-right">{money2(row.insurance, c)}</td>
                                    <td className="py-1.5 pr-4 text-right">{money2(row.remaining, c)}</td>
                                    <td className={`py-1.5 text-right text-xs font-semibold ${statuses.get(row.index) === 'paid' ? THEME_INTENT.positive.text : THEME_INTENT.warning.text}`}>
                                        {statuses.has(row.index) ? t(`liabilities:detail.${statuses.get(row.index)}`) : ''}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </section>
    );
};

export default Liabilities;
