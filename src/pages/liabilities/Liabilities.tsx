/**
 * Loans page (Epic E09 — TGLA-036, TGLA-289, TGLA-291): net worth, debt curve and ratio, the loans, and for one loan
 * its schedule, its dated changes and an early repayment simulator. Borrower insurance takes one of three bases and
 * may come from another insurer, debited apart; consumer-type loans get a shorter form.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Landmark, Plus, Trash2, TrendingDown, X } from 'lucide-react';
import './liabilitiesI18n';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { THEME_INTENT } from '../../constants/themeTokens';
import { staggerDelayMs } from '../../constants/animations';
import { AnimatedNumber } from '../../components/ui/AnimatedNumber';
import AnimatedCounter from '../../components/AnimatedCounter';
import Button from '../../components/Button';
import { SkeletonBlock, SkeletonFigure, SkeletonRegion, SkeletonRows } from '../../components/ui/skeleton/Skeleton';
import { DebtCurveChart } from '../../components/liabilities/DebtCurveChart';
import { PaymentBreakdownChart, PAYMENT_PART_COLORS } from '../../components/liabilities/PaymentBreakdownChart';
import { formatCurrency } from '../../utils/currency';
import { LIABILITY_MARKS } from '../../components/icons/assets/marks';
import { ICON_SIZE } from '../../constants/icons';
import {
    debtCurve,
    paymentBreakdown,
    BANK_RENT_SHARE,
    bankDebtRatio,
    monthlyPayments,
    type CashflowIncome,
    type ToDisplay,
    liabilityService,
    repaidShare,
    repaidShareOf,
    simulateEarlyRepayment,
    type EarlyRepaymentSimulation,
    type LiabilityError,
    type LiabilityInput,
    type LiabilityOverview,
    type NetWorthSummary,
} from '../../services/liabilities/liabilityService';
import { buildSchedule, nextPayment, paymentDate } from '../../services/liabilities/amortization';
import { rentService } from '../../services/portfolio/rentService';
import { cashflowService } from '../../services/cashflow/cashflowService';
import type { PaymentStatus } from '../../services/liabilities/cashflowLink';
import type { RecurringSeries } from '../../types/cashflow';
import { renegotiationAdvice } from '../../services/liabilities/rateWatch';
import {
    CONSUMER_LOAN_KINDS,
    LIABILITY_KINDS,
    PROPERTY_LOAN_KINDS,
    SIMPLE_LOAN_KINDS,
    type EarlyRepaymentMode,
    type InsuranceMode,
    type Liability,
    type LiabilityInsurance,
    type LiabilityKind,
    type MarketRate,
} from '../../types/liabilities';

const card = 'rounded-2xl bg-card p-6 border border-border';
const field = 'w-full rounded-lg px-3 py-2 text-sm bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';
const label = 'block text-xs font-semibold text-secondary mb-1';
const primaryButton = 'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold bg-primary text-on-primary hover:opacity-90 disabled:opacity-50';
const ghostButton = 'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm border border-subtle text-secondary hover:text-primary hover:bg-subtle';
const today = (): string => new Date().toISOString().slice(0, 10);
const MODES: EarlyRepaymentMode[] = ['reduce_duration', 'reduce_payment', 'full'];
const INSURANCE_MODES: InsuranceMode[] = ['initial', 'remaining', 'fixed'];

const num = (value: string): number => Number(value.replace(',', '.'));
const isSimple = (kind: LiabilityKind): boolean => SIMPLE_LOAN_KINDS.includes(kind);
const defaultDuration = (kind: LiabilityKind): string => (isSimple(kind) ? '24' : '240');

/** Borrower insurance as typed in a form: a basis, its rate or monthly amount, the insurer and who debits it. */
interface InsuranceState { mode: InsuranceMode; value: string; insurer: string; separate: boolean; account: string }

const emptyInsurance = (): InsuranceState => ({ mode: 'initial', value: '', insurer: '', separate: false, account: '' });

const fromInsurance = (insurance: LiabilityInsurance | null | undefined): InsuranceState => (insurance ? {
    mode: insurance.mode,
    value: String(insurance.mode === 'fixed' ? insurance.monthlyAmount ?? '' : insurance.annualRate ?? ''),
    insurer: insurance.insurer ?? '',
    separate: insurance.paidSeparately === true,
    account: insurance.paymentAccountId ?? '',
} : emptyInsurance());

/** The contract typed, or null when no premium is given (no insurance, or the insurance ends). */
function toInsurance(state: InsuranceState): LiabilityInsurance | null {
    const value = num(state.value);
    if (!(value > 0)) return null;
    return {
        mode: state.mode,
        ...(state.mode === 'fixed' ? { monthlyAmount: value } : { annualRate: value }),
        ...(state.insurer.trim() ? { insurer: state.insurer.trim() } : {}),
        ...(state.separate ? { paidSeparately: true, ...(state.account ? { paymentAccountId: state.account } : {}) } : {}),
    };
}

/** Insurance in force on a day: the loan's, replaced by each insurance change dated up to that day. */
function insuranceOn(loan: Liability, day: string): LiabilityInsurance | null {
    let current: LiabilityInsurance | null = loan.insurance ?? null;
    for (const event of [...loan.events].sort((a, b) => a.date.localeCompare(b.date))) {
        if (event.date.slice(0, 10) > day) break;
        if (event.type === 'insurance') current = event.insurance;
    }
    return current;
}

/** Which early repayment rule applies to a kind of loan (see penaltyFor in the engine). */
const penaltyRule = (kind: LiabilityKind): 'property' | 'consumer' | 'none' =>
    PROPERTY_LOAN_KINDS.includes(kind) ? 'property' : CONSUMER_LOAN_KINDS.includes(kind) ? 'consumer' : 'none';

interface FormState {
    name: string; kind: LiabilityKind; principal: string; rate: string; startDate: string; duration: string; deferral: string;
    currency: string; share: string; fees: string; lender: string; linked: string; account: string;
    insurance: InsuranceState;
    /** Consumer-type loans hide the insurance until asked */
    insuranceOpen: boolean;
}

type TextField = Exclude<keyof FormState, 'kind' | 'insurance' | 'insuranceOpen'>;

const emptyForm = (currency: string): FormState => ({
    name: '', kind: 'amortizing', principal: '', rate: '', startDate: today(), duration: defaultDuration('amortizing'), deferral: '',
    currency, share: '100', fees: '', lender: '', linked: '', account: '', insurance: emptyInsurance(), insuranceOpen: false,
});

/** The insurance block shows for property loans, and for the others once asked for or already filled. */
/** The loan's own mark (TGLA-340), in muted ink beside its name. */
const LoanKindMark: React.FC<{ kind: LiabilityKind }> = ({ kind }) => {
    const Mark = LIABILITY_MARKS[kind];
    return <Mark size={ICON_SIZE.base} aria-hidden="true" className="text-tertiary shrink-0" />;
};

const insuranceShown = (form: FormState): boolean => !isSimple(form.kind) || form.insuranceOpen || form.insurance.value.trim() !== '';

function toInput(form: FormState): LiabilityInput {
    const simple = isSimple(form.kind);
    const insurance = insuranceShown(form) ? toInsurance(form.insurance) : null;
    const fees = num(form.fees);
    const deferral = simple ? 0 : Math.round(num(form.deferral));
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
        ...(insurance ? { insurance } : {}),
        ...(fees > 0 ? { fees } : {}),
        ...(form.lender.trim() ? { lender: form.lender.trim() } : {}),
        ...(form.linked ? { linkedInstrumentId: form.linked } : {}),
        ...(form.account ? { paymentAccountId: form.account } : {}),
    };
}

interface InsuranceFieldsProps {
    value: InsuranceState;
    onChange: (next: InsuranceState) => void;
    accounts: Array<{ id: string; name: string }>;
}

/** Basis and premium of the borrower insurance, its insurer, and the account a separate premium leaves from. */
const InsuranceFields: React.FC<InsuranceFieldsProps> = ({ value, onChange, accounts }) => {
    const { t } = useTranslation();
    const set = <K extends keyof InsuranceState>(key: K, next: InsuranceState[K]): void => onChange({ ...value, [key]: next });
    return (
        <>
            <label><span className={label}>{t('liabilities:insurance.mode')}</span>
                <select className={field} value={value.mode} onChange={event => set('mode', event.target.value as InsuranceMode)}>
                    {INSURANCE_MODES.map(mode => <option key={mode} value={mode}>{t(`liabilities:insurance.modes.${mode}`)}</option>)}
                </select>
            </label>
            <label><span className={label}>{value.mode === 'fixed' ? t('liabilities:insurance.monthly') : t('liabilities:insurance.rate')}</span>
                <input className={field} inputMode="decimal" value={value.value} onChange={event => set('value', event.target.value)} />
            </label>
            <label><span className={label}>{t('liabilities:insurance.insurer')}</span>
                <input className={field} value={value.insurer} maxLength={140} onChange={event => set('insurer', event.target.value)} />
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm text-secondary">
                <input type="checkbox" className="rounded-sm border-subtle bg-subtle text-primary focus:ring-primary focus:border-primary" checked={value.separate} onChange={event => set('separate', event.target.checked)} />
                {t('liabilities:insurance.separate')}
            </label>
            {value.separate && (
                <label><span className={label}>{t('liabilities:insurance.account')}</span>
                    <select className={field} value={value.account} onChange={event => set('account', event.target.value)}>
                        <option value="">{t('liabilities:insurance.sameAccount')}</option>
                        {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                    </select>
                </label>
            )}
        </>
    );
};

/** A figure next to the main one, like the chips of the cash flow overview. */
const HeroChip: React.FC<{ title: string; hint?: string; children: React.ReactNode; testId?: string }> = ({ title, hint, children, testId }) => (
    <div className="flex-1 min-w-36 rounded-xl bg-subtle border border-subtle px-4 py-3 space-y-1" title={hint} data-testid={testId}>
        <p className="text-xs font-bold text-tertiary">{title}</p>
        {children}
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
    const monthName = useCallback((period: string): string => (/^\d{4}-\d{2}$/.test(period)
        ? new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${period}-01T00:00:00Z`))
        : date(period)), [locale, date]);

    const [overviews, setOverviews] = useState<LiabilityOverview[] | null>(null);
    const [toDisplay, setToDisplay] = useState<ToDisplay>(() => (amount: number) => amount);
    const [netWorth, setNetWorth] = useState<NetWorthSummary | null>(null);
    /** Income typed by the user (overrides the cash flow), and the cash flow's own figure */
    const [typedIncome, setTypedIncome] = useState<number | null>(null);
    const [cashflowIncome, setCashflowIncome] = useState<CashflowIncome | null>(null);
    /** Rents of the let properties (Epic E57), when the income is typed and the cash flow shows none */
    const [leaseRents, setLeaseRents] = useState(0);
    const [incomeDraft, setIncomeDraft] = useState<string | null>(null);
    const [form, setForm] = useState<FormState | null>(null);
    const [formError, setFormError] = useState<LiabilityError | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [suggestions, setSuggestions] = useState<RecurringSeries[]>([]);
    const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
    const [market, setMarket] = useState<MarketRate | null>(null);
    const [offerOpen, setOfferOpen] = useState(false);
    const [offerRate, setOfferRate] = useState('');

    const reload = useCallback(async (): Promise<void> => {
        const [list, worth, converter] = await Promise.all([liabilityService.list(), liabilityService.getNetWorth(baseCurrency), liabilityService.getConverter(baseCurrency)]);
        setToDisplay(() => converter);
        setOverviews(list);
        setNetWorth(worth);
        setSuggestions(await liabilityService.listSuggestions(baseCurrency));
    }, [baseCurrency]);

    useEffect(() => {
        void reload();
        void liabilityService.getMonthlyIncome().then(setTypedIncome);
        void liabilityService.getCashflowIncome(baseCurrency).then(setCashflowIncome);
        void Promise.all([rentService.list(), liabilityService.getConverter(baseCurrency)]).then(([list, convert]) => setLeaseRents(list.reduce((sum, item) => sum + convert(item.balance.rent, item.currency), 0)));
        void liabilityService.getMarketRate().then(setMarket);
        void cashflowService.listCashAccounts().then(list => setAccounts(list.map(item => ({ id: item.id, name: item.instituteName ? `${item.instituteName} · ${item.name}` : item.name }))));
    }, [reload, baseCurrency]);

    const loans = useMemo(() => overviews ?? [], [overviews]);
    const cashflowTotal = cashflowIncome && cashflowIncome.other + cashflowIncome.rents;
    // An income typed by hand is without the rents: they are added from the cash flow, else from the leases
    const rents = Math.round(cashflowIncome?.rents || (typedIncome !== null ? leaseRents : 0));
    const income = typedIncome ?? cashflowTotal;
    const ratio = useMemo(() => bankDebtRatio(loans, typedIncome ?? cashflowIncome?.other ?? 0, rents, toDisplay), [loans, typedIncome, cashflowIncome, rents, toDisplay]);
    // The capital-due card follows the selection (TGLA-337): one loan once it is opened, every loan otherwise.
    // Net worth and the debt ratio stay household-wide.
    const scoped = useMemo(() => {
        const one = loans.find(item => item.liability.id === selectedId);
        return one ? [one] : loans;
    }, [loans, selectedId]);
    const monthlyTotal = useMemo(() => monthlyPayments(scoped, toDisplay), [scoped, toDisplay]);
    const scopedDebt = useMemo(
        () => scoped.reduce((sum, item) => sum + toDisplay(item.remainingShare, item.liability.currency), 0),
        [scoped, toDisplay],
    );
    const curve = useMemo(() => {
        const list = scoped.map(item => item.liability);
        if (!list.length) return [];
        const start = list.map(item => item.startDate).sort()[0];
        const months = Math.max(...list.map(item => buildSchedule(item).rows.length));
        return debtCurve(list, start, Math.min(600, months), toDisplay);
    }, [scoped, toDisplay]);
    // Same card, two views (TGLA-332): the capital due over time, or what each monthly payment is made of
    const [chartView, setChartView] = useState<'curve' | 'breakdown'>('curve');
    const breakdown = useMemo(() => paymentBreakdown(scoped.map(item => item.liability), toDisplay), [scoped, toDisplay]);
    const instruments = useMemo(() => {
        const seen = new Map<string, string>();
        for (const position of positions) if (position.instrumentId && !seen.has(position.instrumentId)) seen.set(position.instrumentId, position.instrument || position.symbol);
        return [...seen.entries()];
    }, [positions]);
    const selected = loans.find(item => item.liability.id === selectedId) ?? null;
    const repaid = useMemo(() => repaidShare(scoped), [scoped]);
    const lastEnd = useMemo(() => scoped.map(item => item.endDate).sort().at(-1) ?? null, [scoped]);
    const worthwhile = useMemo(
        () => (market ? loans.filter(item => renegotiationAdvice(item.liability, market, today()).worthwhile) : []),
        [loans, market],
    );

    const openForm = (): void => { setForm(emptyForm(baseCurrency)); setFormError(null); };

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

    const saveIncome = async (): Promise<void> => {
        const parsed = incomeDraft === null ? NaN : num(incomeDraft);
        const value = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
        await liabilityService.setMonthlyIncome(value);
        setTypedIncome(value);
        setIncomeDraft(null);
    };

    const switchToCashflowIncome = async (): Promise<void> => {
        await liabilityService.setMonthlyIncome(null);
        setTypedIncome(null);
        setIncomeDraft(null);
    };

    const applyOffer = async (): Promise<void> => {
        const value = await liabilityService.setManualMarketRate(num(offerRate));
        if (!value) return;
        setMarket(value);
        setOfferOpen(false);
        setOfferRate('');
    };

    const setField = (key: TextField) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>): void => {
        setForm(current => (current ? { ...current, [key]: event.target.value } : current));
    };

    /** A new kind keeps the duration typed, but moves an untouched default (240 months) to the kind's (24 for consumer credit). */
    const setKind = (event: React.ChangeEvent<HTMLSelectElement>): void => {
        const kind = event.target.value as LiabilityKind;
        setForm(current => (current ? { ...current, kind, duration: current.duration === defaultDuration(current.kind) ? defaultDuration(kind) : current.duration } : current));
    };

    return (
        <div className="space-y-6" data-testid="liabilities-page">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-subtle">
                <div className="min-w-0 space-y-1">
                    <h1 className="text-3xl font-bold text-primary">{t('liabilities:title')}</h1>
                    <p className="text-sm text-secondary">{t('liabilities:subtitle')}</p>
                </div>
                <Button onClick={openForm} className="flex items-center gap-2 self-start lg:self-auto">
                    <Plus size={16} /> {t('liabilities:add')}
                </Button>
            </div>

            {overviews === null ? (
                <SkeletonRegion label={t('liabilities:loading')} className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        {Array.from({ length: 3 }, (_, index) => (
                            <div key={index} className={card}>
                                <SkeletonBlock className="h-3 w-24 mb-3" />
                                <SkeletonFigure />
                            </div>
                        ))}
                    </div>
                    <div className={card}><SkeletonRows rows={3} /></div>
                </SkeletonRegion>
            ) : (
                <div className="space-y-6 animate-fade-in-up">
                    {form && (
                        <section className={`${card} space-y-4`} aria-label={t('liabilities:add')}>
                            <h2 className="text-sm font-bold text-primary">{t('liabilities:add')}</h2>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                                <label><span className={label}>{t('liabilities:form.name')}</span><input className={field} value={form.name} onChange={setField('name')} /></label>
                                <label><span className={label}>{t('liabilities:form.kind')}</span>
                                    <select className={field} value={form.kind} onChange={setKind}>
                                        {LIABILITY_KINDS.map(kind => <option key={kind} value={kind}>{t(`liabilities:kinds.${kind}`)}</option>)}
                                    </select>
                                </label>
                                <label><span className={label}>{t('liabilities:form.principal')}</span><input className={field} inputMode="decimal" value={form.principal} onChange={setField('principal')} /></label>
                                <label><span className={label}>{t('liabilities:form.rate')}</span><input className={field} inputMode="decimal" value={form.rate} onChange={setField('rate')} /></label>
                                <label><span className={label}>{t('liabilities:form.startDate')}</span><input className={field} type="date" value={form.startDate} onChange={setField('startDate')} /></label>
                                <label><span className={label}>{t('liabilities:form.duration')}</span><input className={field} inputMode="numeric" value={form.duration} onChange={setField('duration')} /></label>
                                {!isSimple(form.kind) && (
                                    <label><span className={label}>{t('liabilities:form.deferral')}</span><input className={field} inputMode="numeric" value={form.deferral} onChange={setField('deferral')} /></label>
                                )}
                                <label><span className={label}>{t('liabilities:form.currency')}</span><input className={field} value={form.currency} maxLength={3} onChange={setField('currency')} /></label>
                                <label><span className={label}>{t('liabilities:form.share')}</span><input className={field} inputMode="decimal" value={form.share} onChange={setField('share')} /></label>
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
                                {insuranceShown(form) ? (
                                    <fieldset className="sm:col-span-2 lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 rounded-xl border border-subtle p-3" data-testid="insurance-fields">
                                        <legend className="px-1 text-xs font-semibold text-secondary">{t('liabilities:insurance.title')}</legend>
                                        <InsuranceFields value={form.insurance} accounts={accounts} onChange={insurance => setForm(current => (current ? { ...current, insurance } : current))} />
                                    </fieldset>
                                ) : (
                                    <div className="sm:col-span-2 lg:col-span-4">
                                        <button type="button" className={ghostButton} onClick={() => setForm(current => (current ? { ...current, insuranceOpen: true } : current))}>
                                            <Plus size={16} />{t('liabilities:insurance.add')}
                                        </button>
                                    </div>
                                )}
                            </div>
                            {formError && <p role="alert" className={`text-sm ${THEME_INTENT.negative.text}`}>{t(`liabilities:errors.${formError}`)}</p>}
                            <div className="flex gap-2">
                                <button type="button" className={primaryButton} onClick={() => void save()}>{t('liabilities:form.save')}</button>
                                <button type="button" className={ghostButton} onClick={() => setForm(null)}>{t('liabilities:form.cancel')}</button>
                            </div>
                        </section>
                    )}

                    {suggestions.length > 0 && (
                        <section className={`${card} space-y-3`} data-testid="loan-suggestions">
                            <div className="space-y-1">
                                <h2 className="text-sm font-bold text-primary">{t('liabilities:suggestions.title')}</h2>
                                <p className="text-xs text-tertiary">{t('liabilities:suggestions.hint')}</p>
                            </div>
                            <ul className="divide-y divide-subtle">
                                {suggestions.map((series, index) => (
                                    <li key={series.key} className="animate-row-in flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm" style={{ animationDelay: `${staggerDelayMs(index)}ms` }}>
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

                    {loans.length === 0 ? (
                        <section className={`${card} flex flex-col items-center text-center gap-3 py-12`}>
                            <Landmark size={32} className="text-tertiary" aria-hidden="true" />
                            <p className="text-sm text-secondary max-w-md">{t('liabilities:empty')}</p>
                            <Button onClick={openForm} className="flex items-center gap-2"><Plus size={16} /> {t('liabilities:add')}</Button>
                        </section>
                    ) : (
                        <>
                            <section className={`${card} space-y-6`} data-testid="debt-curve">
                                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                                    <div className="space-y-2 min-w-0">
                                        <p className="text-xs font-bold text-tertiary">
                                            {selected ? t('liabilities:kpi.debtOf', { name: selected.liability.name }) : t('liabilities:kpi.debt')}
                                        </p>
                                        <AnimatedCounter value={selected ? scopedDebt : netWorth?.totalLiabilities ?? 0} currency={baseCurrency} locale={locale} options={{ maximumFractionDigits: 0 }} className="block text-4xl sm:text-5xl font-bold text-primary tabular-nums" />
                                        <div className="space-y-1.5 max-w-sm" data-testid="repaid-share">
                                            <RepaidBar share={repaid} />
                                            {lastEnd && <p className="text-xs text-tertiary">{t('liabilities:chart.summary', { percent: Math.round(repaid * 100), date: date(lastEnd) })}</p>}
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap gap-3 lg:max-w-2xl w-full">
                                        <HeroChip title={t('liabilities:kpi.netWorth')} hint={t('liabilities:kpi.netWorthHint')}>
                                            <AnimatedCounter value={netWorth?.netWorth ?? 0} currency={baseCurrency} locale={locale} options={{ maximumFractionDigits: 0 }} className={`block text-lg font-bold tabular-nums ${(netWorth?.netWorth ?? 0) >= 0 ? 'text-primary' : THEME_INTENT.negative.text}`} />
                                        </HeroChip>
                                        <HeroChip title={t(selected ? 'liabilities:kpi.monthlyOf' : 'liabilities:kpi.monthly')}>
                                            <AnimatedCounter value={monthlyTotal} currency={baseCurrency} locale={locale} options={{ maximumFractionDigits: 0 }} className="block text-lg font-bold text-primary tabular-nums" />
                                        </HeroChip>
                                        <HeroChip title={t('liabilities:kpi.debtRatio')} hint={t('liabilities:kpi.debtRatioHint')} testId="debt-ratio-chip">
                                            <p className={`text-lg font-bold tabular-nums ${ratio !== null && ratio > 35 ? THEME_INTENT.warning.text : 'text-primary'}`} data-testid="debt-ratio">
                                                {ratio === null ? '—' : <AnimatedNumber value={ratio / 100} locale={locale} options={{ style: 'percent', maximumFractionDigits: 1 }} />}
                                            </p>
                                        </HeroChip>
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    <div className="flex flex-wrap items-end justify-between gap-3">
                                        <div className="space-y-1">
                                            <h2 className="text-sm font-bold text-primary">{t(chartView === 'curve' ? 'liabilities:curve' : 'liabilities:breakdown.title')}</h2>
                                            <p className="text-xs text-tertiary">{t(chartView === 'curve' ? 'liabilities:chart.hint' : 'liabilities:breakdown.hint')}</p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-4">
                                            {chartView === 'curve' ? (
                                                <div className="flex items-center gap-4 text-xs text-secondary">
                                                    <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full bg-primary" aria-hidden="true" />{t('liabilities:chart.paid')}</span>
                                                    <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-primary opacity-60" aria-hidden="true" />{t('liabilities:chart.projected')}</span>
                                                </div>
                                            ) : (
                                                <div className="flex items-center gap-4 text-xs text-secondary">
                                                    {(['principal', 'interest', 'insurance'] as const).filter(part => part !== 'insurance' || breakdown.some(point => point.insurance > 0)).map(part => (
                                                        <span key={part} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: PAYMENT_PART_COLORS[part] }} aria-hidden="true" />{t(`liabilities:breakdown.${part}`)}</span>
                                                    ))}
                                                </div>
                                            )}
                                            <div role="group" aria-label={t('liabilities:breakdown.switch')} className="flex items-center gap-1 rounded-lg bg-subtle p-1 border border-subtle">
                                                {(['curve', 'breakdown'] as const).map(view => (
                                                    <button key={view} type="button" aria-pressed={chartView === view} onClick={() => setChartView(view)}
                                                        className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${chartView === view ? 'bg-card text-primary border border-subtle' : 'text-secondary hover:text-primary'}`}>
                                                        {t(`liabilities:breakdown.views.${view}`)}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="h-64">
                                        {chartView === 'curve'
                                            ? <DebtCurveChart data={curve} today={today()} currency={baseCurrency} locale={locale} />
                                            : <PaymentBreakdownChart data={breakdown} currency={baseCurrency} locale={locale} />}
                                    </div>
                                </div>
                            </section>

                            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                                <section className={`${card} xl:col-span-2 space-y-4`} data-testid="loan-list">
                                    <div className="flex items-center justify-between gap-3">
                                        <h2 className="text-sm font-bold text-primary">{t('liabilities:list.title')}</h2>
                                        <span className="text-xs text-tertiary">{t('liabilities:list.count', { count: loans.length })}</span>
                                    </div>
                                    <ul className="divide-y divide-subtle">
                                        {loans.map((item, index) => {
                                            const share = repaidShareOf(item.liability.principal, item.remaining);
                                            const isSelected = selectedId === item.liability.id;
                                            return (
                                                <li key={item.liability.id} className="animate-row-in" style={{ animationDelay: `${staggerDelayMs(index)}ms` }}>
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedId(isSelected ? null : item.liability.id)}
                                                        aria-expanded={isSelected}
                                                        className={`w-full text-left grid grid-cols-2 sm:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] items-center gap-x-4 gap-y-2 px-3 py-3 -mx-3 rounded-xl transition-colors ${isSelected ? 'bg-subtle' : 'hover:bg-subtle'}`}
                                                    >
                                                        <span className="col-span-2 sm:col-span-1 min-w-0 space-y-1.5">
                                                            <span className="flex items-center gap-2 text-sm font-semibold text-primary min-w-0">
                                                                <LoanKindMark kind={item.liability.kind} />
                                                                <span className="truncate">{item.liability.name}</span>
                                                            </span>
                                                            <span className="block text-xs text-tertiary truncate">
                                                                {[t(`liabilities:kinds.${item.liability.kind}`), item.liability.lender, item.liability.share < 1 ? `${t('liabilities:list.share')} ${Math.round(item.liability.share * 100)} %` : ''].filter(Boolean).join(' · ')}
                                                            </span>
                                                            <RepaidBar share={share} compact />
                                                        </span>
                                                        <Figure title={t('liabilities:list.remaining')} value={money(item.remaining, item.liability.currency)} />
                                                        <Figure title={t('liabilities:list.monthly')} value={money2(item.monthlyPayment, item.liability.currency)} />
                                                        <Figure title={t('liabilities:list.end')} value={date(item.endDate)} />
                                                    </button>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </section>

                                <div className="space-y-6">
                                    <section className={`${card} space-y-3`} data-testid="rate-watch">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="space-y-1">
                                                <h2 className="text-sm font-bold text-primary">{t('liabilities:rates.title')}</h2>
                                                <p className="text-xs text-tertiary">{t('liabilities:rates.market')}</p>
                                            </div>
                                            <TrendingDown size={18} className="text-tertiary shrink-0" aria-hidden="true" />
                                        </div>
                                        <p className="text-2xl font-bold tabular-nums text-primary">{market ? `${market.value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %` : '—'}</p>
                                        <p className="text-xs text-tertiary">
                                            {market
                                                ? market.source === 'ecb'
                                                    ? t('liabilities:rates.sourceEcbAuto', { period: monthName(market.period) })
                                                    : t('liabilities:rates.sourceOffer', { date: date(market.period) })
                                                : t('liabilities:rates.none')}
                                        </p>
                                        <p className={`rounded-lg px-3 py-2 text-xs ${worthwhile.length > 0 ? `${THEME_INTENT.positive.bgSubtle} ${THEME_INTENT.positive.text}` : 'bg-subtle text-secondary'}`} data-testid="rate-verdict">
                                            {worthwhile.length > 0
                                                ? t('liabilities:rates.verdictYes', { count: worthwhile.length })
                                                : t('liabilities:rates.verdictNo')}
                                        </p>
                                        <p className="text-xs text-tertiary">{t('liabilities:rates.notifyHint')}</p>
                                        {market?.source === 'manual' ? (
                                            <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => void liabilityService.clearManualMarketRate().then(setMarket)}>
                                                {t('liabilities:rates.backToEcb')}
                                            </button>
                                        ) : offerOpen ? (
                                            <div className="flex items-end gap-2">
                                                <label className="flex-1"><span className={label}>{t('liabilities:rates.manual')}</span>
                                                    <input className={field} inputMode="decimal" value={offerRate} onChange={event => setOfferRate(event.target.value)} autoFocus />
                                                </label>
                                                <button type="button" className={ghostButton} onClick={() => void applyOffer()}>{t('liabilities:rates.apply')}</button>
                                            </div>
                                        ) : (
                                            <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => setOfferOpen(true)}>
                                                {t('liabilities:rates.offer')}
                                            </button>
                                        )}
                                    </section>

                                    <section className={`${card} space-y-2`} data-testid="income-card">
                                        <p className="text-xs font-bold text-tertiary">{t('liabilities:income')}</p>
                                        {incomeDraft !== null ? (
                                            <div className="flex items-center gap-2">
                                                <input className={`${field} min-w-0`} inputMode="decimal" value={incomeDraft} onChange={event => setIncomeDraft(event.target.value)} aria-label={t('liabilities:income')} autoFocus />
                                                <button type="button" className={`${ghostButton} shrink-0 whitespace-nowrap`} onClick={() => void saveIncome()}>{t('common:buttons.save')}</button>
                                            </div>
                                        ) : (
                                            <p className="text-2xl font-bold tabular-nums text-primary">{income ? money(income) : '—'}</p>
                                        )}
                                        <p className="text-xs text-tertiary">
                                            {typedIncome !== null
                                                ? t('liabilities:incomeSource.typed')
                                                : cashflowIncome !== null ? t('liabilities:incomeSource.cashflow') : t('liabilities:incomeSource.none')}
                                        </p>
                                        {rents > 0 && (
                                            <p className="text-xs text-tertiary">
                                                {t(typedIncome !== null ? 'liabilities:incomeSource.rentsAdded' : 'liabilities:incomeSource.rentsIncluded', { rents: money(rents), percent: Math.round(BANK_RENT_SHARE * 100) })}
                                            </p>
                                        )}
                                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                                            {incomeDraft === null && (
                                                <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => setIncomeDraft(income ? String(income) : '')}>
                                                    {t('liabilities:incomeSource.edit')}
                                                </button>
                                            )}
                                            {typedIncome !== null && cashflowIncome !== null && (
                                                <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => void switchToCashflowIncome()}>
                                                    {t('liabilities:incomeSource.useCashflow', { amount: money(cashflowTotal ?? 0) })}
                                                </button>
                                            )}
                                        </div>
                                    </section>
                                </div>
                            </div>
                        </>
                    )}

                    {selected && (
                        <LoanDetail
                            key={selected.liability.id}
                            loan={selected.liability}
                            market={market}
                            accounts={accounts}
                            assets={instruments}
                            money2={money2}
                            date={date}
                            onClose={() => setSelectedId(null)}
                            onChanged={reload}
                        />
                    )}
                </div>
            )}
        </div>
    );
};

/** Paid back so far, 0 % (all due) to 100 % (repaid), in the brand colour like every progress bar (TGLA-300). */
const RepaidBar: React.FC<{ share: number; compact?: boolean }> = ({ share, compact = false }) => {
    const { t } = useTranslation();
    const percent = Math.round(share * 100);
    return (
        <span className="flex items-center gap-2" role="img" aria-label={t('liabilities:kpi.repaid', { percent })}>
            <span className={`flex-1 rounded-full bg-subtle overflow-hidden ${compact ? 'h-1' : 'h-2'}`}>
                <span
                    className="block h-full rounded-full bg-primary animate-grow-width"
                    style={{ '--target-width': `${percent}%` } as React.CSSProperties}
                />
            </span>
            {compact && <span className="tabular-nums text-tertiary text-xs">{percent} %</span>}
        </span>
    );
};

const Figure: React.FC<{ title: string; value: string }> = ({ title, value }) => (
    <span className="min-w-0 sm:text-right">
        <span className="block text-xs font-semibold text-tertiary">{title}</span>
        <span className="block text-sm font-semibold text-primary tabular-nums truncate">{value}</span>
    </span>
);

interface DetailProps {
    loan: Liability;
    market: MarketRate | null;
    accounts: Array<{ id: string; name: string }>;
    /** Assets of the portfolio, by id and name */
    assets: Array<[string, string]>;
    money2: (value: number, currency: string) => string;
    date: (day: string) => string;
    onClose: () => void;
    onChanged: () => Promise<void>;
}

type EventKind = 'rate' | 'early_repayment' | 'insurance';

const LoanDetail: React.FC<DetailProps> = ({ loan, market, accounts, assets, money2, date, onClose, onChanged }) => {
    const { t } = useTranslation();
    const [showAll, setShowAll] = useState(false);
    const [eventKind, setEventKind] = useState<EventKind>('rate');
    const [eventDate, setEventDate] = useState(today());
    const [eventValue, setEventValue] = useState('');
    const [eventMode, setEventMode] = useState<EarlyRepaymentMode>('reduce_duration');
    const [eventPenalty, setEventPenalty] = useState('');
    const [eventInsurance, setEventInsurance] = useState<InsuranceState>(() => fromInsurance(insuranceOn(loan, today())));
    const [eventError, setEventError] = useState<LiabilityError | null>(null);
    const [simAmount, setSimAmount] = useState('');
    const [simDate, setSimDate] = useState(today());
    const [simMode, setSimMode] = useState<EarlyRepaymentMode>('reduce_duration');
    const [simPenalty, setSimPenalty] = useState('');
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
    const next = useMemo(() => nextPayment(schedule, today()), [schedule]);
    const insurance = useMemo(() => insuranceOn(loan, today()), [loan]);

    const addEvent = async (): Promise<void> => {
        const value = num(eventValue);
        const event = eventKind === 'rate'
            ? { date: eventDate, type: 'rate' as const, annualRate: value }
            : eventKind === 'insurance'
                ? { date: eventDate, type: 'insurance' as const, insurance: toInsurance(eventInsurance) }
                : {
                    date: eventDate, type: 'early_repayment' as const, amount: eventMode === 'full' ? 0 : value, mode: eventMode,
                    ...(eventPenalty.trim() ? { penalty: num(eventPenalty) } : {}),
                };
        const result = await liabilityService.addEvent(loan.id, event);
        if (result.success === false) { setEventError(result.error); return; }
        setEventError(null);
        setEventValue('');
        setEventPenalty('');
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

    const linkAsset = async (instrumentId: string): Promise<void> => {
        await liabilityService.linkToAsset(loan.id, instrumentId || null);
        await onChanged();
    };

    const simulate = (): void => {
        const amount = num(simAmount);
        if (simMode !== 'full' && !(amount > 0)) return;
        setSimulation(simulateEarlyRepayment(loan, amount, simDate, simMode, simPenalty.trim() ? num(simPenalty) : undefined));
    };

    const insuranceLabel = (contract: LiabilityInsurance | null): string => {
        if (!contract) return t('liabilities:insurance.ended');
        const premium = contract.mode === 'fixed'
            ? t('liabilities:insurance.perMonth', { amount: money2(contract.monthlyAmount ?? 0, c) })
            : `${contract.annualRate ?? 0} % · ${t(`liabilities:insurance.modes.${contract.mode}`)}`;
        return [premium, contract.insurer, contract.paidSeparately ? t('liabilities:insurance.apart') : ''].filter(Boolean).join(' · ');
    };

    const eventLabel = (event: Liability['events'][number]): string => {
        if (event.type === 'rate') return `${t('liabilities:events.rate')} · ${event.annualRate} %`;
        if (event.type === 'insurance') return `${t('liabilities:events.insurance')} · ${insuranceLabel(event.insurance)}`;
        const charged = event.penalty !== undefined ? ` · ${t('liabilities:events.penaltyCharged', { amount: money2(event.penalty, c) })}` : '';
        return `${t('liabilities:events.early_repayment')} · ${event.mode === 'full' ? t('liabilities:events.modes.full') : `${money2(event.amount, c)} · ${t(`liabilities:events.modes.${event.mode}`)}`}${charged}`;
    };

    return (
        <section className={`${card} space-y-6 animate-fade-in-up`} aria-label={loan.name} data-testid="liability-detail">
            <header className="flex items-start justify-between gap-4">
                <div>
                    <h2 className="text-lg font-bold text-primary">{loan.name}</h2>
                    <p className="text-xs text-tertiary">{t('liabilities:detail.totals', { interest: money2(schedule.totalInterest, c), insurance: money2(schedule.totalInsurance, c), penalties: money2(schedule.totalPenalties, c) })}</p>
                    {next && (
                        <p className="text-xs text-tertiary" data-testid="payment-split">
                            {next.insurance > 0
                                ? t('liabilities:detail.split', { installment: money2(next.payment, c), premium: money2(next.insurance, c) })
                                : t('liabilities:detail.splitNoInsurance', { installment: money2(next.payment, c) })}
                            {insurance && ` · ${insuranceLabel(insurance)}`}
                        </p>
                    )}
                    {schedule.totalInsurance > 0 && <p className="text-xs text-tertiary">{t('liabilities:detail.insuranceCost', { total: money2(schedule.totalInsurance, c) })}</p>}
                </div>
                <div className="flex gap-2">
                    <button type="button" className={ghostButton} onClick={() => void removeLoan()}><Trash2 size={16} />{t('liabilities:detail.delete')}</button>
                    <button type="button" className={ghostButton} onClick={onClose} aria-label={t('liabilities:detail.close')}><X size={16} /></button>
                </div>
            </header>

            {assets.length > 0 && (
                <label className="block max-w-sm"><span className={label}>{t('liabilities:form.linked')}</span>
                    <select className={field} value={loan.linkedInstrumentId ?? ''} onChange={event => void linkAsset(event.target.value)}>
                        <option value="">{t('liabilities:form.none')}</option>
                        {assets.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                </label>
            )}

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
                        {eventKind !== 'insurance' && !(eventKind === 'early_repayment' && eventMode === 'full') && (
                            <label><span className={label}>{eventKind === 'early_repayment' ? t('liabilities:events.amount') : t('liabilities:events.value')}</span><input className={field} inputMode="decimal" value={eventValue} onChange={event => setEventValue(event.target.value)} /></label>
                        )}
                        {eventKind === 'early_repayment' && (
                            <>
                                <label><span className={label}>{t('liabilities:events.mode')}</span>
                                    <select className={field} value={eventMode} onChange={event => setEventMode(event.target.value as EarlyRepaymentMode)}>
                                        {MODES.map(mode => <option key={mode} value={mode}>{t(`liabilities:events.modes.${mode}`)}</option>)}
                                    </select>
                                </label>
                                <label><span className={label}>{t('liabilities:events.penalty')}</span><input className={field} inputMode="decimal" value={eventPenalty} placeholder={t('liabilities:events.penaltyDefault')} onChange={event => setEventPenalty(event.target.value)} /></label>
                            </>
                        )}
                        {eventKind === 'insurance' && <InsuranceFields value={eventInsurance} accounts={accounts} onChange={setEventInsurance} />}
                    </div>
                    {eventKind === 'insurance' && <p className="text-xs text-tertiary">{t('liabilities:insurance.eventHint')}</p>}
                    {eventError && <p role="alert" className={`text-sm ${THEME_INTENT.negative.text}`}>{t(`liabilities:errors.${eventError}`)}</p>}
                    <button type="button" className={primaryButton} onClick={() => void addEvent()}>{t('liabilities:events.add')}</button>
                </div>

                <div className="space-y-3">
                    <h3 className="text-sm font-bold text-primary">{t('liabilities:simulator.title')}</h3>
                    <div className="grid grid-cols-2 gap-3">
                        <label><span className={label}>{t('liabilities:events.amount')}</span><input className={field} inputMode="decimal" value={simAmount} onChange={event => setSimAmount(event.target.value)} disabled={simMode === 'full'} /></label>
                        <label><span className={label}>{t('liabilities:events.date')}</span><input className={field} type="date" value={simDate} onChange={event => setSimDate(event.target.value)} /></label>
                        <label><span className={label}>{t('liabilities:events.mode')}</span>
                            <select className={field} value={simMode} onChange={event => setSimMode(event.target.value as EarlyRepaymentMode)}>
                                {MODES.map(mode => <option key={mode} value={mode}>{t(`liabilities:events.modes.${mode}`)}</option>)}
                            </select>
                        </label>
                        <label><span className={label}>{t('liabilities:events.penalty')}</span><input className={field} inputMode="decimal" value={simPenalty} placeholder={t('liabilities:events.penaltyDefault')} onChange={event => setSimPenalty(event.target.value)} /></label>
                    </div>
                    <p className="text-xs text-tertiary">{t(`liabilities:simulator.rules.${penaltyRule(loan.kind)}`)}</p>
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
                            <tr className="text-left text-xs text-tertiary">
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
                            {rows.map((row, index) => (
                                <tr key={row.index} className="animate-row-in border-t border-subtle tabular-nums" style={{ animationDelay: `${staggerDelayMs(index)}ms` }}>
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
