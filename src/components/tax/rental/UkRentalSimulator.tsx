/**
 * Letting simulator for the United Kingdom (Epic E55 — TGLA-364): actual expenses or the property allowance for a let
 * home, rent-a-room for a lodger, with finance costs as a basic-rate credit and replaced furniture listed item by
 * item. A replacement without a receipt is kept out. The figures can start from a home of the user; they stay in the
 * page until saved.
 */
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle, Plus, Trash2 } from 'lucide-react';
import { compareUkRental, type ReplacementItem, type UkRentalOutcome } from '../../../services/tax/jurisdictions/uk/rental';
import { isScottish } from '../../../services/tax/jurisdictions/uk/taxBands';
import { StepList, useReportFormat } from '../TaxReportView';
import { sumOf } from '../../../services/tax/yearAmounts';
import type { RentalSource } from '../../../services/tax/rental/rentalPrefill';
import { AmountField, FIELD_CLASS, ResultRow } from './fields';
import { RentalSourceBar } from './RentalSource';

type UkLettingKind = 'let' | 'lodger';
const KINDS: readonly UkLettingKind[] = ['let', 'lodger'];

interface Props {
    taxYear: string;
    otherIncome: number;
    /** Nation of the profile: Scotland has its own bands */
    nation?: string | null;
}

export const UkRentalSimulator: React.FC<Props> = ({ taxYear, otherIncome: initialIncome, nation }) => {
    const { t } = useTranslation();
    const { money } = useReportFormat('GBP');
    const [kind, setKind] = useState<UkLettingKind>('let');
    const [rents, setRents] = useState(0);
    const [expenses, setExpenses] = useState(0);
    const [financeCosts, setFinanceCosts] = useState(0);
    const [losses, setLosses] = useState(0);
    const [otherIncome, setOtherIncome] = useState(initialIncome);
    const [replacements, setReplacements] = useState<ReplacementItem[]>([]);

    const startFrom = (source: RentalSource | null): void => {
        const amounts = source?.amounts ?? {};
        if (source) setKind(source.kind as UkLettingKind);
        setRents(amounts.rents ?? 0);
        setExpenses(sumOf(amounts, ['management', 'insurance', 'repairs', 'condominium', 'otherCosts']));
        setFinanceCosts(amounts.loanInterest ?? 0);
        setLosses(amounts.earlierLosses ?? 0);
    };
    const figures = { kind, amounts: { rents, otherCosts: expenses, loanInterest: financeCosts, earlierLosses: losses } };

    const comparison = useMemo(() => {
        try {
            return compareUkRental({ kind, rents, expenses, financeCosts, replacements, otherIncome, lossesBroughtForward: losses, scottish: isScottish(nation) }, taxYear);
        } catch {
            return null;
        }
    }, [kind, rents, expenses, financeCosts, replacements, otherIncome, losses, nation, taxYear]);

    const updateItem = (index: number, patch: Partial<ReplacementItem>): void =>
        setReplacements(items => items.map((item, position) => (position === index ? { ...item, ...patch } : item)));

    const allowanceLabel = t(`tax:optimization.rental.methods.${kind === 'lodger' ? 'rentARoom' : 'allowance'}`);
    const outcome = (result: UkRentalOutcome, label: string): React.ReactNode => (
        <div className={`rounded-xl border p-4 space-y-2 ${comparison?.best === result.method ? 'border-positive/40 bg-positive/5' : 'border-subtle bg-subtle/40'}`}>
            <h4 className="text-sm font-semibold text-primary">{label}</h4>
            <dl className="space-y-1 text-xs">
                <ResultRow label={t('tax:optimization.rental.profit')} value={money(result.profit)} />
                {result.financeCostCredit > 0 && <ResultRow label={t('tax:optimization.rental.financeCredit')} value={money(result.financeCostCredit)} />}
                <ResultRow label={t('tax:optimization.rental.incomeTax')} value={money(result.tax)} strong />
                {result.lossCarried > 0 && <ResultRow label={t('tax:optimization.rental.carriedForward')} value={money(result.lossCarried)} />}
                {result.financeCostsCarried > 0 && <ResultRow label={t('tax:optimization.rental.financeCarried')} value={money(result.financeCostsCarried)} />}
            </dl>
            <div className="text-xs pt-2 border-t border-subtle">
                <StepList steps={result.steps} currency="GBP" />
            </div>
        </div>
    );

    return (
        <div className="space-y-5">
            <RentalSourceBar jurisdiction="UK" taxYear={taxYear} kinds={KINDS} onPick={startFrom} figures={figures} />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <label className="flex flex-col gap-1 text-xs text-secondary">
                    {t('tax:optimization.rental.kind')}
                    <select value={kind} onChange={event => setKind(event.target.value as UkLettingKind)} className={FIELD_CLASS}>
                        <option value="let">{t('tax:optimization.rental.kinds.let')}</option>
                        <option value="lodger">{t('tax:optimization.rental.kinds.lodger')}</option>
                    </select>
                </label>
                <AmountField label={t('tax:optimization.rental.rents')} value={rents} onChange={setRents} />
                <AmountField label={t('tax:optimization.rental.expenses')} value={expenses} onChange={setExpenses} />
                {kind === 'let' && <AmountField label={t('tax:optimization.rental.financeCosts')} value={financeCosts} onChange={setFinanceCosts} />}
                <AmountField label={t('tax:optimization.rental.propertyLosses')} value={losses} onChange={setLosses} />
                <AmountField label={t('tax:optimization.rental.otherIncome')} value={otherIncome} onChange={setOtherIncome} />
            </div>

            {kind === 'let' && (
                <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <h4 className="text-sm font-semibold text-primary">{t('tax:optimization.rental.replacements')}</h4>
                            <p className="text-xs text-secondary">{t('tax:optimization.rental.replacementsHint')}</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setReplacements(items => [...items, { label: '', cost: 0, hasReceipt: true }])}
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline shrink-0"
                        >
                            <Plus size={14} aria-hidden="true" />
                            {t('tax:optimization.rental.addItem')}
                        </button>
                    </div>
                    {replacements.length > 0 && (
                        <ul className="space-y-2">
                            {replacements.map((item, index) => (
                                <li key={index} className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_auto_auto] gap-2 items-end">
                                    <label className="flex flex-col gap-1 text-xs text-secondary">
                                        {t('tax:optimization.rental.itemLabel')}
                                        <input
                                            type="text"
                                            value={item.label}
                                            placeholder={t('tax:optimization.rental.itemPlaceholder')}
                                            onChange={event => updateItem(index, { label: event.target.value })}
                                            className={FIELD_CLASS}
                                        />
                                    </label>
                                    <AmountField label={t('tax:optimization.rental.itemCost')} value={item.cost} onChange={value => updateItem(index, { cost: value })} />
                                    <label className="inline-flex items-center gap-2 text-xs text-secondary pb-2">
                                        <input type="checkbox" checked={item.hasReceipt} onChange={event => updateItem(index, { hasReceipt: event.target.checked })} className="rounded border-subtle text-brand focus:ring-primary" />
                                        {t('tax:optimization.rental.hasReceipt')}
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setReplacements(items => items.filter((_, position) => position !== index))}
                                        aria-label={t('tax:optimization.rental.removeItem')}
                                        className="p-2 text-secondary hover:text-negative"
                                    >
                                        <Trash2 size={16} aria-hidden="true" />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            {comparison && (
                <div className="space-y-3">
                    {comparison.saving > 0 && (
                        <div className="flex items-center gap-2 rounded-xl bg-positive/10 border border-positive/30 p-3">
                            <CheckCircle size={16} className="text-positive shrink-0" aria-hidden="true" />
                            <p className="text-sm text-primary">
                                {t('tax:optimization.rental.best', { regime: comparison.best === 'actual' ? t('tax:optimization.rental.methods.actual') : allowanceLabel, saving: money(comparison.saving) })}
                            </p>
                        </div>
                    )}
                    {comparison.itemsWithoutReceipt > 0 && (
                        <div className="flex items-start gap-2 rounded-xl bg-warning/10 border border-warning/30 p-3">
                            <AlertTriangle size={16} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                            <p className="text-xs text-secondary">{t('tax:optimization.rental.withoutReceipt', { count: comparison.itemsWithoutReceipt })}</p>
                        </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {outcome(comparison.actual, t('tax:optimization.rental.methods.actual'))}
                        {outcome(comparison.allowance, allowanceLabel)}
                    </div>
                </div>
            )}
        </div>
    );
};
