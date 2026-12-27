/**
 * Letting simulator for France (Epic E55 — TGLA-364): micro or real regime, unfurnished or furnished (LMNP), with the
 * furniture listed item by item. A piece without an invoice is shown but kept out of the real regime, as the law
 * requires proof of every expense. The figures can start from a home of the user; they stay in the page until saved.
 */
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle, Plus, Trash2 } from 'lucide-react';
import { compareRentalRegimes, type FurnitureItem, type LettingKind, type RegimeOutcome } from '../../../services/tax/jurisdictions/fr/rental';
import { StepList, useReportFormat } from '../TaxReportView';
import { sumOf } from '../../../services/tax/rental/rentalYear';
import type { RentalSource } from '../../../services/tax/rental/rentalPrefill';
import { AmountField, FIELD_CLASS, ResultRow } from './fields';
import { RentalSourceBar } from './RentalSource';

const KINDS: readonly LettingKind[] = ['unfurnished', 'longTerm', 'touristClassified', 'touristUnclassified'];

interface Props {
    taxYear: string;
    otherIncome: number;
    shares: number;
}

export const FrRentalSimulator: React.FC<Props> = ({ taxYear, otherIncome: initialIncome, shares: initialShares }) => {
    const { t } = useTranslation();
    const { money } = useReportFormat('EUR');
    const [kind, setKind] = useState<LettingKind>('longTerm');
    const [rents, setRents] = useState(0);
    const [charges, setCharges] = useState(0);
    const [loanInterest, setLoanInterest] = useState(0);
    const [works, setWorks] = useState(0);
    const [energyWorks, setEnergyWorks] = useState(0);
    const [propertyPrice, setPropertyPrice] = useState(0);
    const [carried, setCarried] = useState(0);
    const [otherIncome, setOtherIncome] = useState(initialIncome);
    const [shares, setShares] = useState(initialShares > 0 ? initialShares : 1);
    const [furniture, setFurniture] = useState<FurnitureItem[]>([]);

    /** Part of the interest shown that is the insurance of the loan */
    const [loanInsurance, setLoanInsurance] = useState(0);

    const startFrom = (source: RentalSource | null): void => {
        const amounts = source?.amounts ?? {};
        if (source) setKind(source.kind as LettingKind);
        setRents(amounts.rents ?? 0);
        setCharges(sumOf(amounts, ['management', 'insurance', 'propertyTax', 'condominium', 'otherCosts']));
        setLoanInterest(sumOf(amounts, ['loanInterest', 'loanInsurance']));
        setLoanInsurance(amounts.loanInsurance ?? 0);
        setWorks(amounts.repairs ?? 0);
        setEnergyWorks(amounts.energyWorks ?? 0);
        setPropertyPrice(amounts.propertyPrice ?? 0);
        setCarried(amounts.earlierLosses ?? 0);
    };
    const insured = Math.min(loanInsurance, loanInterest);
    const figures = { kind, amounts: { rents, otherCosts: charges, repairs: works, energyWorks, loanInterest: loanInterest - insured, loanInsurance: insured, propertyPrice, earlierLosses: carried } };

    const furnished = kind !== 'unfurnished';
    const comparison = useMemo(() => {
        try {
            return compareRentalRegimes({
                kind, rents, charges, loanInterest, works,
                energyWorks: furnished ? 0 : energyWorks,
                propertyPrice: furnished ? propertyPrice : 0,
                furniture: furnished ? furniture : [],
                otherIncome, shares, carriedForward: carried,
            }, taxYear);
        } catch {
            return null;
        }
    }, [kind, rents, charges, loanInterest, works, energyWorks, propertyPrice, furniture, otherIncome, shares, carried, furnished, taxYear]);

    const updateItem = (index: number, patch: Partial<FurnitureItem>): void =>
        setFurniture(items => items.map((item, position) => (position === index ? { ...item, ...patch } : item)));

    const outcome = (regime: RegimeOutcome, label: string): React.ReactNode => (
        <div className={`rounded-xl border p-4 space-y-2 ${comparison?.best === regime.regime && regime.available ? 'border-positive/40 bg-positive/5' : 'border-subtle bg-subtle/40'}`}>
            <h4 className="text-sm font-semibold text-primary">{label}</h4>
            {!regime.available ? (
                <p className="text-xs text-secondary">{t('tax:optimization.rental.unavailable')}</p>
            ) : (
                <>
                    <dl className="space-y-1 text-xs">
                        <ResultRow label={t('tax:optimization.rental.taxableIncome')} value={money(regime.taxableIncome)} />
                        {regime.globalDeficit > 0 && <ResultRow label={t('tax:optimization.rental.globalDeficit')} value={money(regime.globalDeficit)} />}
                        {regime.depreciation && <ResultRow label={t('tax:optimization.rental.depreciation')} value={money(regime.depreciation.building + regime.depreciation.furniture)} />}
                        {regime.depreciation && regime.depreciation.smallEquipment > 0 && <ResultRow label={t('tax:optimization.rental.smallEquipment')} value={money(regime.depreciation.smallEquipment)} />}
                        <ResultRow label={t('tax:optimization.rental.incomeTax')} value={money(regime.incomeTax)} />
                        <ResultRow label={t('tax:optimization.rental.socialContributions')} value={money(regime.socialContributions)} />
                        <ResultRow label={t('tax:optimization.rental.total')} value={money(regime.total)} strong />
                        {regime.carriedForward > 0 && <ResultRow label={t('tax:optimization.rental.carriedForward')} value={money(regime.carriedForward)} />}
                    </dl>
                    <div className="text-xs pt-2 border-t border-subtle">
                        <StepList steps={regime.steps} currency="EUR" />
                    </div>
                </>
            )}
        </div>
    );

    return (
        <div className="space-y-5">
            <RentalSourceBar jurisdiction="FR" taxYear={taxYear} kinds={KINDS} onPick={startFrom} figures={figures} />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <label className="flex flex-col gap-1 text-xs text-secondary">
                    {t('tax:optimization.rental.kind')}
                    <select value={kind} onChange={event => setKind(event.target.value as LettingKind)} className={FIELD_CLASS}>
                        {KINDS.map(item => <option key={item} value={item}>{t(`tax:optimization.rental.kinds.${item}`)}</option>)}
                    </select>
                </label>
                <AmountField label={t('tax:optimization.rental.rents')} value={rents} onChange={setRents} />
                <AmountField label={t('tax:optimization.rental.charges')} value={charges} onChange={setCharges} />
                <AmountField label={t('tax:optimization.rental.loanInterest')} value={loanInterest} onChange={setLoanInterest} />
                <AmountField label={t('tax:optimization.rental.works')} value={works} onChange={setWorks} />
                {furnished
                    ? <AmountField label={t('tax:optimization.rental.propertyPrice')} value={propertyPrice} onChange={setPropertyPrice} />
                    : <AmountField label={t('tax:optimization.rental.energyWorks')} value={energyWorks} onChange={setEnergyWorks} />}
                <AmountField label={t('tax:optimization.rental.carried')} value={carried} onChange={setCarried} />
                <AmountField label={t('tax:optimization.rental.otherIncome')} value={otherIncome} onChange={setOtherIncome} />
                <AmountField label={t('tax:optimization.rental.shares')} value={shares} onChange={value => setShares(Math.max(1, value))} step={0.25} />
            </div>

            {furnished && (
                <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <h4 className="text-sm font-semibold text-primary">{t('tax:optimization.rental.furniture')}</h4>
                            <p className="text-xs text-secondary">{t('tax:optimization.rental.furnitureHint')}</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setFurniture(items => [...items, { label: '', cost: 0, hasInvoice: true }])}
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline shrink-0"
                        >
                            <Plus size={14} aria-hidden="true" />
                            {t('tax:optimization.rental.addItem')}
                        </button>
                    </div>
                    {furniture.length > 0 && (
                        <ul className="space-y-2">
                            {furniture.map((item, index) => (
                                <li key={index} className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr_auto_auto] gap-2 items-end">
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
                                    <AmountField label={t('tax:optimization.rental.itemYears')} value={item.years} placeholder={comparison ? String(comparison.furnitureYears) : undefined} onChange={value => updateItem(index, { years: value > 0 ? value : undefined })} step={1} />
                                    <label className="inline-flex items-center gap-2 text-xs text-secondary pb-2">
                                        <input type="checkbox" checked={item.hasInvoice} onChange={event => updateItem(index, { hasInvoice: event.target.checked })} className="rounded border-subtle text-brand focus:ring-primary" />
                                        {t('tax:optimization.rental.hasInvoice')}
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setFurniture(items => items.filter((_, position) => position !== index))}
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
                    {comparison.micro.available && comparison.real.available && comparison.saving > 0 && (
                        <div className="flex items-center gap-2 rounded-xl bg-positive/10 border border-positive/30 p-3">
                            <CheckCircle size={16} className="text-positive shrink-0" aria-hidden="true" />
                            <p className="text-sm text-primary">
                                {t('tax:optimization.rental.best', { regime: t(`tax:optimization.rental.regimes.${comparison.best}`), saving: money(comparison.saving) })}
                            </p>
                        </div>
                    )}
                    {comparison.mayBeProfessional && <Warning text={t('tax:optimization.rental.mayBeProfessional')} />}
                    {comparison.itemsWithoutInvoice > 0 && <Warning text={t('tax:optimization.rental.withoutInvoice', { count: comparison.itemsWithoutInvoice })} />}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {outcome(comparison.micro, t('tax:optimization.rental.regimes.micro'))}
                        {outcome(comparison.real, t('tax:optimization.rental.regimes.real'))}
                    </div>
                </div>
            )}
        </div>
    );
};

const Warning: React.FC<{ text: string }> = ({ text }) => (
    <div className="flex items-start gap-2 rounded-xl bg-warning/10 border border-warning/30 p-3">
        <AlertTriangle size={16} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-secondary">{text}</p>
    </div>
);
