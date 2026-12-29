/**
 * The cheapest legal way to file (Epic E58 — TGLA-384): every choice the law leaves, what each option costs, and the
 * one kept. What depends on someone else is explained and settled in the household. Then the legal ways to pay less.
 */
import React, { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Scale } from 'lucide-react';
import { LeverCard } from '../LeverCard';
import { useReportFormat } from '../TaxReportView';
import { usePersonName } from '../../../hooks/usePersonName';
import { declarationService } from '../../../services/tax/declaration/declarationService';
import type { DeclarationChoice } from '../../../services/tax/declaration/declaration';
import { groupLevers, type TaxLever } from '../../../services/tax/engine/levers';
import { taxOptimizationService } from '../../../services/tax/taxOptimizationService';
import type { FiscalProfile } from '../../../types/types.backend';
import { OfficialLink, type StepProps } from './shared';

const ChoiceCard: React.FC<{ choice: DeclarationChoice; currency: string; choose: (id: string, value: string | null) => Promise<void>; goTo: StepProps['goTo'] }> = ({ choice, currency, choose, goTo }) => {
    const { t, i18n } = useTranslation();
    const { money, params } = useReportFormat(currency, { wholeAmounts: true });
    const personName = usePersonName();
    const name = useId();
    const kind = choice.id.split(':')[0];
    const base = `tax:prepare.choices.${kind}`;
    const values = { ...params(choice.params), name: personName(choice.memberId ?? 'self') };
    const { settledIn } = choice;
    return (
        <fieldset className="space-y-3 rounded-2xl border border-subtle bg-card p-5">
            <legend className="sr-only">{t(`${base}.title`, values)}</legend>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-sm font-semibold text-primary" aria-hidden="true">{t(`${base}.title`, values)}</p>
                {choice.best !== undefined && choice.saving > 0 && <span className="rounded-full bg-positive/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-positive">{t('tax:prepare.choices.saving', { amount: money(choice.saving) })}</span>}
            </div>
            <p className="text-xs leading-relaxed text-secondary">{t(`${base}.text`, values)}</p>
            <div className="space-y-2">
                {choice.options.map(({ value, total, claims }) => {
                    const content = (
                        <>
                            <span className="min-w-0 flex-1">
                                {t(`${base}.options.${value}`, values)}
                                {claims && <span className="block text-xs text-secondary">{claims.map(({ memberId, claim }) => t(`tax:prepare.choices.claimed.${claim}`, { name: personName(memberId) })).join(' · ')}</span>}
                            </span>
                            {value === choice.best && choice.saving > 0 && <span className="text-xs font-medium text-positive">{t('tax:prepare.choices.best')}</span>}
                            {total !== undefined && <span className="tabular-nums text-secondary">{money(total)}</span>}
                        </>
                    );
                    const className = `flex items-center gap-3 rounded-xl border p-3 text-sm text-primary ${value === choice.chosen ? 'border-primary bg-subtle/50' : 'border-subtle'}`;
                    return settledIn ? <div key={value} className={className}>{content}</div> : (
                        <label key={value} className={`cursor-pointer hover:bg-subtle/50 ${className}`}>
                            <input type="radio" name={name} value={value} checked={value === choice.chosen} className="border-subtle text-brand focus:ring-primary"
                                onChange={() => { void choose(choice.id, value === choice.best && !choice.advisory ? null : value); }} />
                            {content}
                        </label>
                    );
                })}
            </div>
            {i18n.exists(`${base}.warning`) && <p className="text-xs leading-relaxed text-warning">{t(`${base}.warning`, values)}</p>}
            <div className="flex flex-wrap items-center gap-3">
                {settledIn && <button type="button" onClick={() => goTo(settledIn)} className="text-xs font-medium text-brand hover:underline">{t(`tax:prepare.choices.settleIn.${settledIn}`)}</button>}
                {choice.officialUrl && <OfficialLink href={choice.officialUrl}>{t('tax:optimization.officialSource')}</OfficialLink>}
                {choice.legalRef && <span className="text-xs text-tertiary">{choice.legalRef}</span>}
            </div>
        </fieldset>
    );
};

export const BestStep: React.FC<StepProps & { profile: FiscalProfile }> = ({ prepared, profile, onChange, goTo }) => {
    const { t } = useTranslation();
    const { declaration } = prepared;
    const { taxYear, currency, choices, saving } = declaration;
    const { money } = useReportFormat(currency, { wholeAmounts: true });
    const [levers, setLevers] = useState<TaxLever[] | null>(null);
    // A cheaper way that is not the app's to take: it is settled in the household
    const cheaperHousehold = choices.some(({ settledIn, best, chosen, saving: gain }) => settledIn && best !== undefined && best !== chosen && gain > 0);
    const verdict = choices.length === 0 ? 'none' : saving > 0 ? 'total' : cheaperHousehold ? 'noSavingButHousehold' : 'noSaving';

    useEffect(() => {
        let cancelled = false;
        taxOptimizationService.getLevers(taxYear, profile, prepared.scope)
            .then(result => { if (!cancelled) setLevers(groupLevers(result.levers, result.holdings).personal); })
            .catch(() => { if (!cancelled) setLevers([]); });
        return () => { cancelled = true; };
    }, [prepared]); // eslint-disable-line react-hooks/exhaustive-deps -- the prepared return follows the year and the profile

    const choose = async (id: string, value: string | null): Promise<void> => {
        await declarationService.choose(taxYear, profile, id, value, prepared.returnId);
        onChange();
    };

    return (
        <div className="space-y-6">
            <div className="flex items-start gap-3 rounded-2xl border border-brand/20 bg-brand/5 p-5">
                <Scale size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                <p className="text-sm text-primary">{t(`tax:prepare.choices.${verdict}`, { amount: money(saving) })}</p>
            </div>
            {choices.map(choice => <ChoiceCard key={choice.id} choice={choice} currency={currency} choose={choose} goTo={goTo} />)}
            <section aria-labelledby="prepare-levers" className="space-y-3">
                <div>
                    <h3 id="prepare-levers" className="text-lg font-bold text-primary">{t('tax:prepare.levers.title')}</h3>
                    <p className="text-xs text-secondary">{t('tax:prepare.levers.intro')}</p>
                </div>
                {levers === null && <div className="h-24 rounded-2xl border border-subtle bg-card animate-skeleton motion-reduce:animate-none" aria-busy="true" />}
                {levers?.length === 0 && <p className="text-sm text-secondary">{t('tax:optimization.personalEmpty')}</p>}
                {levers?.map(lever => <LeverCard key={lever.id} lever={lever} currency={currency} />)}
                <Link to={`/tax/optimization?year=${encodeURIComponent(taxYear)}`} className="inline-block text-sm font-medium text-brand hover:underline">{t('tax:prepare.levers.all')}</Link>
            </section>
        </div>
    );
};
