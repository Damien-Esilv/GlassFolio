/**
 * « Prepare my return » (Epic E58 — TGLA-384): eight steps, from "do I have to file" to every box to copy, taken up
 * where the user left them. The country's module fills each step: the page never tests the country, and files nothing.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, ArrowRight, Check } from 'lucide-react';
import Button from '../components/Button';
import { EarnedIncomePanel } from '../components/tax/EarnedIncomePanel';
import { TaxRegistryBadge } from '../components/tax/TaxRegistryBadge';
import { TaxYearPicker } from '../components/tax/TaxYearPicker';
import { useReportFormat } from '../components/tax/TaxReportView';
import { AmountsList } from '../components/tax/prepare/AmountsList';
import { BestStep } from '../components/tax/prepare/BestStep';
import { ChecksStep } from '../components/tax/prepare/ChecksStep';
import { BusinessPanel } from '../components/tax/prepare/BusinessPanel';
import { DocumentsStep } from '../components/tax/prepare/DocumentsStep';
import { HouseholdForm } from '../components/tax/prepare/HouseholdForm';
import { RentalPanel } from '../components/tax/prepare/RentalPanel';
import { Card, type StepProps } from '../components/tax/prepare/shared';
import { StartStep } from '../components/tax/prepare/StartStep';
import { SummaryStep } from '../components/tax/prepare/SummaryStep';
import { WindfallPanel } from '../components/tax/prepare/WindfallPanel';
import { STAGGER_DELAY_MS } from '../constants/animations';
import { useDeclaration } from '../hooks/useDeclaration';
import { useTaxYear } from '../hooks/useTaxReport';
import type { ReturnId } from '../services/tax/jurisdictions/types';
import { DECLARATION_STEPS, type DeclarationStep } from '../services/tax/declaration/declaration';
import { CONFIRMED_STEPS, declarationService, type ConfirmedStep, type DeclarationProgress } from '../services/tax/declaration/declarationService';

const isConfirmed = (step: DeclarationStep): step is ConfirmedStep => (CONFIRMED_STEPS as readonly string[]).includes(step);

/** Where the user left off: the first step not confirmed, or whose figures changed since. */
function resumeAt({ state, steps }: DeclarationProgress): DeclarationStep {
    if (state === 'none') return 'start';
    return steps.find(({ status }) => status !== 'confirmed')?.id ?? 'summary';
}

const TaxPrepare: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { profile, jurisdiction, subdivisionId, years, taxYear, setTaxYear } = useTaxYear();
    const [pickedReturn, setPickedReturn] = useState<{ taxYear: string; id: ReturnId } | null>(null);
    const { prepared: loaded, isLoading, failed, refresh, show } = useDeclaration(taxYear, profile, Boolean(jurisdiction), pickedReturn && pickedReturn.taxYear === taxYear ? pickedReturn.id : undefined);
    const prepared = loaded && loaded.declaration.taxYear === taxYear && loaded.declaration.jurisdiction === jurisdiction ? loaded : null;
    const [picked, setPicked] = useState<{ taxYear: string; step: DeclarationStep } | null>(null);
    const [confirming, setConfirming] = useState(false);
    const { money } = useReportFormat(prepared?.declaration.currency ?? 'EUR', { wholeAmounts: true });
    const heading = useRef<HTMLHeadingElement>(null);
    const moved = useRef(false);

    // Settled once a year is loaded: saving something must not move the user to another step
    useEffect(() => {
        if (prepared && picked?.taxYear !== prepared.declaration.taxYear) setPicked({ taxYear: prepared.declaration.taxYear, step: resumeAt(prepared.progress) });
    }, [prepared, picked]);
    const step = picked && picked.taxYear === taxYear ? picked.step : null;

    useEffect(() => {
        if (!moved.current || !step) return;
        moved.current = false;
        heading.current?.focus();
        // On a phone the steps scroll sideways: the current one stays in sight
        document.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    }, [step]);

    const goTo = (next: DeclarationStep): void => {
        if (!taxYear) return;
        moved.current = true;
        setPicked({ taxYear, step: next });
    };
    const index = step ? DECLARATION_STEPS.indexOf(step) : 0;
    const following = DECLARATION_STEPS[index + 1];
    const statusOf = (id: DeclarationStep): 'todo' | 'confirmed' | 'changed' => prepared?.progress.steps.find(item => item.id === id)?.status ?? 'todo';

    const confirm = async (): Promise<void> => {
        if (!taxYear || !step || !isConfirmed(step)) return;
        setConfirming(true);
        try {
            show(await declarationService.confirm(taxYear, profile, step, true, prepared?.returnId));
            goTo(following);
        } finally {
            setConfirming(false);
        }
    };

    const props: StepProps | null = prepared && { prepared, onChange: refresh, goTo };

    return (
        <div className="space-y-6 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-subtle">
                <h1 className="text-3xl font-bold text-primary">{t('tax:prepare.title')}</h1>
                {jurisdiction && taxYear && <TaxYearPicker jurisdiction={jurisdiction} years={years} value={taxYear} onChange={setTaxYear} />}
            </div>

            {jurisdiction && taxYear && <TaxRegistryBadge jurisdiction={jurisdiction} taxYear={taxYear} />}

            <div className="animate-slide-in-left rounded-xl bg-warning/10 border border-warning/30 p-4 flex gap-3">
                <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs text-secondary leading-relaxed">{t('tax:prepare.disclaimer')}</p>
            </div>

            {!jurisdiction && (
                <div className="animate-slide-in-left rounded-xl bg-brand/10 border border-brand/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
                    <div className="flex-1">
                        <h2 className="text-sm font-semibold text-primary mb-1">{t('tax:hub.profileRequired')}</h2>
                        <p className="text-xs text-secondary">{t('tax:hub.profileRequiredDesc')}</p>
                    </div>
                    <Button size="sm" onClick={() => navigate('/settings?tab=fiscal')}>{t('tax:hub.goToSettings')}</Button>
                </div>
            )}

            {failed && !isLoading && <p role="alert" className="rounded-xl border border-negative/30 bg-negative/5 p-4 text-sm text-negative">{t('tax:report.failed')}</p>}

            {jurisdiction && !failed && (!props || !step) && (
                <div className="space-y-3" aria-busy="true" aria-live="polite">
                    <p className="text-sm text-secondary">{t('tax:prepare.loading')}</p>
                    {[0, 1, 2].map(row => <div key={row} className="h-24 rounded-2xl bg-card border border-subtle animate-skeleton motion-reduce:animate-none" />)}
                </div>
            )}

            {prepared && taxYear && prepared.returns.length > 1 && (
                <section aria-labelledby="prepare-returns" className="space-y-3 rounded-2xl border border-subtle bg-card p-5">
                    <div>
                        <h2 id="prepare-returns" className="text-sm font-semibold text-primary">{t('tax:prepare.returns.title')}</h2>
                        <p className="mt-1 text-xs text-secondary leading-relaxed">{t('tax:prepare.returns.intro')}</p>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {prepared.returns.map(({ id, name, state, total }) => (
                            <button key={id} type="button" aria-pressed={id === prepared.returnId} disabled={isLoading && id !== prepared.returnId} onClick={() => setPickedReturn({ taxYear, id })}
                                className={`rounded-xl border p-3 text-left transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${id === prepared.returnId ? 'border-primary bg-subtle/50' : 'border-subtle hover:bg-subtle/50'}`}>
                                <span className="block text-sm font-medium text-primary">{t(`tax:prepare.returns.${id}`, { name: name || t('tax:earnedIncome.partner') })}</span>
                                <span className="block text-xs text-secondary">{t(`tax:prepare.returns.states.${state}`)} · <span className="tabular-nums">{money(total)}</span></span>
                            </button>
                        ))}
                    </div>
                </section>
            )}

            {props && step && jurisdiction && taxYear && (
                <div key={taxYear} className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] animate-slide-in-left" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
                    <nav aria-label={t('tax:prepare.stepsLabel')} className="min-w-0 rounded-2xl border border-subtle bg-card p-2 lg:sticky lg:top-24">
                        <ol className="relative flex gap-1 overflow-x-auto lg:flex-col">
                            {DECLARATION_STEPS.map((id, position) => {
                                const status = statusOf(id);
                                return (
                                    <li key={id} className="shrink-0">
                                        <button type="button" aria-current={id === step ? 'step' : undefined} onClick={() => goTo(id)}
                                            className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${id === step ? 'bg-subtle text-primary' : 'text-secondary hover:text-primary'}`}>
                                            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums ${status === 'confirmed' ? 'border-positive/40 bg-positive/10 text-positive' : status === 'changed' ? 'border-warning/40 bg-warning/10 text-warning' : 'border-subtle'}`} aria-hidden="true">
                                                {status === 'confirmed' ? <Check size={14} /> : position + 1}
                                            </span>
                                            {t(`tax:prepare.steps.${id}`)}
                                            {status !== 'todo' && <span className="sr-only">{t(`tax:prepare.status.${status}`)}</span>}
                                        </button>
                                    </li>
                                );
                            })}
                        </ol>
                    </nav>

                    <div className="min-w-0 space-y-6" aria-busy={isLoading}>
                        <div>
                            <h2 ref={heading} tabIndex={-1} className="text-xl font-bold text-primary focus:outline-hidden">{t(`tax:prepare.steps.${step}`)}</h2>
                            <p className="mt-1 text-sm text-secondary">{t(`tax:prepare.intro.${step}`)}</p>
                            <p role="status" className="text-xs text-secondary">{isLoading ? t('tax:prepare.updating') : ''}</p>
                            {statusOf(step) === 'changed' && <p className="mt-3 rounded-xl border border-warning/30 bg-warning/5 p-3 text-xs text-secondary">{t('tax:prepare.changed')}</p>}
                        </div>

                        {step === 'start' && <StartStep {...props} subdivisionId={subdivisionId} />}
                        {step === 'household' && <HouseholdForm jurisdiction={jurisdiction} taxYear={taxYear} onSaved={confirm} />}
                        {step === 'documents' && <DocumentsStep {...props} years={years} />}
                        {step === 'income' && (
                            <>
                                <EarnedIncomePanel jurisdiction={jurisdiction} taxYear={taxYear} years={years} onChange={refresh} covers={props.prepared.scope.members} />
                                <BusinessPanel jurisdiction={jurisdiction} taxYear={taxYear} onChange={refresh} covers={props.prepared.scope.members} />
                                <RentalPanel jurisdiction={jurisdiction} taxYear={taxYear} properties={props.prepared.properties} onChange={refresh} covers={props.prepared.scope.members} />
                                <WindfallPanel jurisdiction={jurisdiction} taxYear={taxYear} onChange={refresh} covers={props.prepared.scope.members} period={props.prepared.scope.period} />
                            </>
                        )}
                        {(step === 'income' || step === 'charges') && (
                            <Card id="prepare-amounts" title={t(`tax:prepare.amounts.title.${step}`)} intro={t('tax:prepare.amounts.intro')}><AmountsList key={step} {...props} step={step} /></Card>
                        )}
                        {step === 'checks' && <ChecksStep {...props} />}
                        {step === 'best' && <BestStep {...props} profile={profile} />}
                        {step === 'summary' && <SummaryStep {...props} profile={profile} />}

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-4">
                            {index > 0 ? <Button variant="ghost" onClick={() => goTo(DECLARATION_STEPS[index - 1])}><ArrowLeft size={16} aria-hidden="true" />{t('common:buttons.back')}</Button> : <span />}
                            {step === 'start' && <Button onClick={() => goTo(following)}>{t('tax:prepare.begin')}<ArrowRight size={16} aria-hidden="true" /></Button>}
                            {isConfirmed(step) && step !== 'household' && <Button isLoading={confirming} disabled={confirming || isLoading} onClick={() => { void confirm(); }}>{t('tax:prepare.confirm')}<ArrowRight size={16} aria-hidden="true" /></Button>}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default TaxPrepare;
