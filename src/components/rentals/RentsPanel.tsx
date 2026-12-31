/**
 * "Rents" tab of the cash flow (Epic E57): for each let property, what it brings in and costs, its last months, and the
 * question asked when a rent did not come. What the bank shows and what is only worked out are always named.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Pencil, RotateCcw, X } from 'lucide-react';
import Button from '../Button';
import { SkeletonRegion, SkeletonRows } from '../ui/skeleton/Skeleton';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { THEME_INTENT } from '../../constants/themeTokens';
import { formatCurrency } from '../../utils/currency';
import { liabilityService } from '../../services/liabilities/liabilityService';
import { rentService, type RentedAsset } from '../../services/portfolio/rentService';
import { RENT_DECISIONS, type RentDecision, type RentMonth, type RentStatus } from '../../services/portfolio/rentTracking';
import { CASHFLOW_FIELD } from '../cashflow/formStyles';

const card = 'rounded-2xl bg-card p-6 border border-border';
/** Below that, an average is not worth a sentence */
const ALMOST_NOTHING = 1;

const STATUS_CLASS: Record<RentStatus, string> = {
    received: THEME_INTENT.positive.text,
    partial: THEME_INTENT.warning.text,
    expected: 'text-tertiary',
    missing: 'text-error',
    late: THEME_INTENT.warning.text,
    tenant_left: 'text-secondary',
    ignored: 'text-tertiary',
};

interface Format {
    money: (value: number, currency: string, decimals?: number) => string;
    month: (month: string) => string;
    day: (day: string) => string;
    percent: (value: number) => string;
}

function useFormat(): Format {
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    return useMemo(() => {
        const date = (options: Intl.DateTimeFormatOptions) => {
            const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
            return (day: string): string => format.format(new Date(`${day}T00:00:00Z`));
        };
        const monthName = date({ month: 'long', year: 'numeric' });
        return {
            money: (value, currency, decimals = 0) => formatCurrency(value, currency, locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
            month: month => monthName(`${month}-01`),
            day: date({ day: 'numeric', month: 'long' }),
            percent: value => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value / 100),
        };
    }, [locale]);
}

const Figure: React.FC<{ title: string; value: string; strong?: boolean }> = ({ title, value, strong = false }) => (
    <div className="flex-1 min-w-32 rounded-xl bg-subtle border border-subtle px-4 py-3 space-y-1">
        <p className="text-xs font-bold text-tertiary">{title}</p>
        <p className={`text-lg font-bold tabular-nums ${strong ? 'text-brand' : 'text-primary'}`}>{value}</p>
    </div>
);

/** One sentence that says where the user stands with this property. */
function usePhrase(asset: RentedAsset, { money }: Format): string {
    const { t } = useTranslation();
    const { income, balance, currency, paidOut, nature, scpi, loans, costsYear } = asset;
    if (scpi?.holding === 'bare_ownership') return t('cashflow:rents.phrase.bare');
    if (!income || income.monthly <= 0) return t('cashflow:rents.phrase.unknown');
    if (!paidOut) return t('cashflow:rents.phrase.kept', { amount: money(income.monthly, currency) });
    if (loans.length === 0 && nature === 'scpi') return t('cashflow:rents.phrase.scpi', { amount: money(income.monthly, currency) });
    if (loans.length === 0 && !costsYear) return t('cashflow:rents.phrase.noCosts', { amount: money(income.monthly, currency) });
    if (!balance.paysForItself) return t('cashflow:rents.phrase.adds', { amount: money(balance.effort, currency) });
    return balance.effort > -ALMOST_NOTHING ? t('cashflow:rents.phrase.even') : t('cashflow:rents.phrase.pays', { amount: money(-balance.effort, currency) });
}

/** `undoable`: a month of the list has an answer to take back, so every row keeps the room of its button */
const MonthRow: React.FC<{ item: RentMonth; currency: string; format: Format; undoable: boolean; onUndo: () => void }> = ({ item, currency, format, undoable, onUndo }) => {
    const { t } = useTranslation();
    const decided = RENT_DECISIONS.some(decision => decision === item.status);
    return (
        <li className="flex items-center gap-3 py-2 text-sm">
            <span className="flex-1 min-w-0 truncate text-primary first-letter:uppercase">{format.month(item.month)}</span>
            <span className="tabular-nums text-secondary">
                {item.received > 0 && item.received < item.expected
                    ? t('cashflow:rents.expectedOf', { received: format.money(item.received, currency), expected: format.money(item.expected, currency) })
                    : format.money(item.received || item.expected, currency)}
            </span>
            <span className={`w-20 sm:w-28 text-right text-xs font-semibold ${STATUS_CLASS[item.status]}`}>{t(`cashflow:rents.status.${item.status}`)}</span>
            {undoable && <span className="w-7 shrink-0">
                {decided && (
                    <button type="button" onClick={onUndo} aria-label={t('cashflow:rents.undo', { month: format.month(item.month) })} title={t('cashflow:rents.undo', { month: format.month(item.month) })}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-secondary hover:bg-subtle hover:text-primary">
                        <RotateCcw size={14} aria-hidden="true" />
                    </button>
                )}
            </span>}
        </li>
    );
};

type LoanChoice = { id: string; name: string; linkedTo?: string };

const LinkedLoans: React.FC<{ asset: RentedAsset; choices: readonly LoanChoice[]; format: Format; onLink: (loanId: string, instrumentId: string | null) => void }> = ({ asset, choices, format, onLink }) => {
    const { t } = useTranslation();
    const free = choices.filter(({ linkedTo }) => !linkedTo);
    return (
        <div className="space-y-2">
            <h3 className="text-sm font-bold text-primary">{t('cashflow:rents.loans.title')}</h3>
            {asset.loans.length === 0 && <p className="text-sm text-secondary">{t('cashflow:rents.loans.none')}</p>}
            <ul className="space-y-1">
                {asset.loans.map(loan => (
                    <li key={loan.id} className="flex items-start gap-3 rounded-lg bg-subtle px-3 py-2 text-sm">
                        <div className="flex-1 min-w-0">
                            <p className="text-primary break-words">{loan.name}</p>
                            <p className="text-xs tabular-nums text-secondary">
                                {t('cashflow:rents.loans.payment', { amount: format.money(loan.monthlyPayment, asset.currency) })} · {t('cashflow:rents.loans.remaining', { amount: format.money(loan.remaining, asset.currency) })}
                            </p>
                        </div>
                        <button type="button" onClick={() => onLink(loan.id, null)} aria-label={t('cashflow:rents.loans.unlink', { name: loan.name })} className="text-secondary hover:text-primary"><X size={14} aria-hidden="true" /></button>
                    </li>
                ))}
            </ul>
            {free.length > 0 && (
                <label className="block">
                    <span className="block text-xs font-semibold text-secondary mb-1">{t('cashflow:rents.loans.link')}</span>
                    <select className={`${CASHFLOW_FIELD} w-full`} value="" onChange={event => { if (event.target.value) onLink(event.target.value, asset.instrumentId); }}>
                        <option value="">{t('cashflow:rents.loans.choose')}</option>
                        {free.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                </label>
            )}
        </div>
    );
};

interface AssetCardProps {
    asset: RentedAsset;
    loanChoices: readonly LoanChoice[];
    format: Format;
    onDecide: (instrumentId: string, month: string, decision: RentDecision['decision'] | null) => void;
    onVacant: (instrumentId: string) => void;
    onLink: (loanId: string, instrumentId: string | null) => void;
}

const AssetCard: React.FC<AssetCardProps> = ({ asset, loanChoices, format, onDecide, onVacant, onLink }) => {
    const { t } = useTranslation();
    const { instrumentId, currency, months, income, balance, nature, use } = asset;
    const phrase = usePhrase(asset, format);
    const origin = income && income.monthly > 0 ? income.origin : 'none';
    const lastMissing = [...months].reverse().find(({ status }) => status === 'missing');
    const left = months.some(({ status }) => status === 'tenant_left');
    const undoable = months.some(({ status }) => RENT_DECISIONS.some(decision => decision === status));
    const unmatched = months.length > 0 && !months.some(({ received }) => received > 0) && !asset.tenancy?.bankLabel;
    return (
        <section className={`${card} space-y-5`} data-testid={`rented-${instrumentId}`}>
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-lg font-bold text-primary">{asset.name}</h2>
                    <p className="text-xs text-tertiary">{[t(`portfolio:realEstate.natures.${nature}`), use ? t(`portfolio:realEstate.uses.${use}`) : null].filter(Boolean).join(' · ')}</p>
                </div>
                <span className="rounded-full bg-subtle px-3 py-1 text-xs font-semibold text-secondary" title={origin === 'none' ? undefined : t(`cashflow:rents.originHint.${origin}`)}>{t(`cashflow:rents.origin.${origin}`)}</span>
            </header>

            <p className="text-base font-semibold text-primary">{phrase}</p>

            {income && income.monthly > 0 && (
                <div className="flex flex-wrap gap-3">
                    <Figure title={t(`cashflow:rents.figures.${nature === 'scpi' ? 'income' : 'rent'}`)} value={format.money(income.monthly, currency)} />
                    {balance.loanPayment > 0 && <Figure title={t('cashflow:rents.figures.loan')} value={format.money(balance.loanPayment, currency)} />}
                    {balance.costs > 0 && <Figure title={t('cashflow:rents.figures.costs')} value={format.money(balance.costs, currency)} />}
                    {balance.selfFinancing !== null && <Figure title={t('cashflow:rents.figures.selfFinancing')} value={format.percent(balance.selfFinancing)} strong />}
                </div>
            )}
            {nature !== 'scpi' && <p className="text-xs text-tertiary">{asset.costsYear ? t('cashflow:rents.costsHint', { year: asset.costsYear }) : t('cashflow:rents.costsMissing')}</p>}

            {lastMissing && (
                <div role="group" aria-label={t('cashflow:rents.question.title', { month: format.month(lastMissing.month) })} className={`rounded-xl p-4 space-y-3 ${THEME_INTENT.warning.bgSubtle}`}>
                    <div>
                        <p className="text-sm font-bold text-primary">{t('cashflow:rents.question.title', { month: format.month(lastMissing.month) })}</p>
                        <p className="text-sm text-secondary">{t('cashflow:rents.question.body', { amount: format.money(lastMissing.expected, currency), date: format.day(lastMissing.dueDate) })}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {RENT_DECISIONS.map(decision => (
                            <Button key={decision} size="sm" variant="secondary" onClick={() => onDecide(instrumentId, lastMissing.month, decision)}>{t(`cashflow:rents.question.${decision}`)}</Button>
                        ))}
                    </div>
                </div>
            )}
            {left && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-subtle p-4">
                    <div>
                        <p className="text-sm font-bold text-primary">{t('cashflow:rents.left.title')}</p>
                        <p className="text-sm text-secondary">{t('cashflow:rents.left.body')}</p>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => onVacant(instrumentId)}>{t('cashflow:rents.left.action')}</Button>
                </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                {months.length > 0 && (
                    <div className="space-y-1">
                        <h3 className="text-sm font-bold text-primary">{t('cashflow:rents.months')}</h3>
                        <ul className="divide-y divide-subtle">
                            {[...months].reverse().map(item => <MonthRow key={item.month} item={item} currency={currency} format={format} undoable={undoable} onUndo={() => onDecide(instrumentId, item.month, null)} />)}
                        </ul>
                        {unmatched && <p className="text-xs text-secondary">{t('cashflow:rents.noMatch')}</p>}
                    </div>
                )}
                <div className="space-y-4">
                    <LinkedLoans asset={asset} choices={loanChoices} format={format} onLink={onLink} />
                    <Link to={`/positions?revalue=${encodeURIComponent(instrumentId)}`} className="inline-flex items-center gap-2 text-sm font-semibold text-brand hover:underline">
                        <Pencil size={14} aria-hidden="true" />{t(nature === 'scpi' ? 'cashflow:rents.editParts' : 'cashflow:rents.edit')}
                    </Link>
                </div>
            </div>
        </section>
    );
};

export const RentsPanel: React.FC = () => {
    const { t } = useTranslation();
    const { refreshData, revision } = useData();
    const format = useFormat();
    const [assets, setAssets] = useState<RentedAsset[] | null>(null);
    const [loanChoices, setLoanChoices] = useState<LoanChoice[]>([]);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async (): Promise<void> => {
        try {
            const [list, loans] = await Promise.all([rentService.list(), liabilityService.list()]);
            setAssets(list);
            setLoanChoices(loans.map(({ liability: { id, name, linkedInstrumentId } }) => ({ id, name, linkedTo: linkedInstrumentId })));
            setFailed(false);
        } catch {
            setFailed(true);
        }
    }, []);
    useEffect(() => { void load(); }, [load, revision]);

    const act = (action: () => Promise<unknown>) => async (): Promise<void> => {
        await action();
        await load();
    };

    if (failed) return <p className="text-sm text-error" role="alert">{t('cashflow:rents.error')}</p>;
    if (!assets) return <SkeletonRegion label={t('cashflow:loading')} className={card}><SkeletonRows rows={5} /></SkeletonRegion>;
    if (assets.length === 0) {
        return (
            <section className={`${card} space-y-3 text-center`}>
                <h2 className="text-lg font-bold text-primary">{t('cashflow:rents.empty.title')}</h2>
                <p className="text-sm text-secondary">{t('cashflow:rents.empty.body')}</p>
                <Link to="/positions" className="inline-flex text-sm font-semibold text-brand hover:underline">{t('cashflow:rents.empty.action')}</Link>
            </section>
        );
    }
    return (
        <div className="space-y-6">
            <p className="text-sm text-secondary">{t('cashflow:rents.intro')}</p>
            {assets.map(asset => (
                <AssetCard
                    key={asset.instrumentId}
                    asset={asset}
                    loanChoices={loanChoices}
                    format={format}
                    onDecide={(id, month, decision) => { void act(() => rentService.decide(id, month, decision))(); }}
                    onVacant={id => { void act(async () => { await rentService.markVacant(id); await refreshData(); })(); }}
                    onLink={(loanId, id) => { void act(() => liabilityService.linkToAsset(loanId, id))(); }}
                />
            ))}
        </div>
    );
};
