/**
 * « Inheritance » (Epic E60): what would be passed on, to whom, and the tax, for the user, their partner, or a relative
 * whose file they type. What the app knows is filled in; the rest is asked.
 */
import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, UserPlus } from 'lucide-react';
import '../services/tax/estate/estateI18n';
import Button from '../components/Button';
import { AddRelative } from '../components/tax/estate/AddRelative';
import { AfterStep } from '../components/tax/estate/AfterStep';
import { AssetsStep } from '../components/tax/estate/AssetsStep';
import { FamilyStep } from '../components/tax/estate/FamilyStep';
import { LearnStep } from '../components/tax/estate/LearnStep';
import { SavingsStep } from '../components/tax/estate/SavingsStep';
import { SharesStep } from '../components/tax/estate/SharesStep';
import { PageSelect } from '../components/tax/PageSelect';
import { PdfButton } from '../components/tax/PdfButton';
import { ProfileRequired } from '../components/tax/ProfileRequired';
import { StepsLayout } from '../components/tax/StepsLayout';
import { useAuth } from '../context/AuthContext';
import { useEstate, type EstateState } from '../hooks/useEstate';
import { useEstateText } from '../hooks/useEstateText';
import { normalizeText } from '../services/cashflow/text';
import type { EstateSide } from '../services/tax/estate/estate';
import { whoOf, type EstateCase } from '../services/tax/estate/estateService';
import { everyoneIn } from '../services/tax/estate/estateWords';

const STEPS = ['learn', 'assets', 'family', 'shares', 'savings', 'after'] as const;
type Step = typeof STEPS[number];
const isStep = (value: string | null): value is Step => (STEPS as readonly (string | null)[]).includes(value);

const WhoPicker: React.FC<Pick<EstateState, 'item' | 'side'> & { cases: NonNullable<EstateState['cases']>; onPick: (who: string) => void }> = ({ cases, item, side, onPick }) => {
    const { t } = useTranslation();
    const options = everyoneIn(cases, (key, params) => t(key, params ?? {})).map(({ who, name }) => ({ value: who, label: name }));
    return <PageSelect label={t('estate:who.label')} value={item ? whoOf(item.id, side) : undefined} options={options} onChange={onPick} />;
};

/** The file of the person shown, as a document */
const EstatePdf: React.FC<{ item: EstateCase; side: EstateSide }> = ({ item, side }) => {
    const text = useEstateText(item, side);
    const { jurisdiction } = item.file;
    const name = normalizeText(item.file[side]?.name).toLowerCase().replace(/ /g, '-');
    return (
        <PdfButton label={text.t('tax:report.downloadPdf')} size="md" format={text} fileName={['glassfolio-estate', jurisdiction.toLowerCase(), name].filter(Boolean).join('-')}
            build={async texts => (await import('../services/tax/export/estatePdf')).buildEstatePdf(item, side, texts)} />
    );
};

const TaxEstate: React.FC = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const { jurisdiction = null, subdivisionId } = user?.preferences?.fiscalProfile ?? {};
    const [searchParams, setSearchParams] = useSearchParams();
    const go = (change: { step?: Step; who?: string }): void => setSearchParams(current => ({ ...Object.fromEntries(current), ...change }), { replace: true });
    const pick = (who: string): void => go({ who });
    const { cases, failed, item, side, update, add, remove } = useEstate(jurisdiction, subdivisionId ?? undefined, searchParams.get('who'), pick);
    const [adding, setAdding] = useState(false);
    const asked = searchParams.get('step');
    const step: Step = isStep(asked) ? asked : 'learn';

    return (
        <div className="space-y-6 w-full">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-subtle">
                <h1 className="text-3xl font-bold text-primary">{t('estate:title')}</h1>
                {cases && (
                    <div className="flex flex-wrap items-center gap-2">
                        <WhoPicker cases={cases} item={item} side={side} onPick={pick} />
                        <Button variant="secondary" aria-expanded={adding} onClick={() => setAdding(true)}><UserPlus size={16} aria-hidden="true" />{t('estate:who.add')}</Button>
                        {item && <EstatePdf item={item} side={side} />}
                    </div>
                )}
            </div>

            <div className="animate-slide-in-left rounded-xl bg-warning/10 border border-warning/30 p-4 flex gap-3">
                <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs text-secondary leading-relaxed">{t(`estate:disclaimer.${jurisdiction ?? 'FR'}`)}</p>
            </div>

            {!jurisdiction && <ProfileRequired />}
            {failed && <p role="alert" className="rounded-xl border border-error/30 bg-error/5 p-4 text-sm text-error">{t('estate:failed')}</p>}
            {jurisdiction && !failed && !item && (
                <div className="space-y-3" aria-busy="true" aria-live="polite">
                    <p className="text-sm text-secondary">{t('estate:loading')}</p>
                    {[0, 1, 2].map(row => <div key={row} className="h-24 rounded-2xl bg-card border border-subtle animate-skeleton motion-reduce:animate-none" />)}
                </div>
            )}
            {adding && <AddRelative onAdd={add} onClose={() => setAdding(false)} />}

            {item && (
                <StepsLayout
                    label={t('estate:stepsLabel')}
                    steps={STEPS.map(id => ({ id, label: t(`estate:steps.${id}`) }))}
                    current={step}
                    onPick={next => go({ step: next })}
                    intro={t(`estate:intro.${step}`)}
                >
                    {step === 'learn' && <LearnStep item={item} side={side} goTo={next => go({ step: next })} />}
                    {step === 'assets' && <AssetsStep key={item.id} item={item} side={side} update={update} remove={remove} />}
                    {step === 'family' && <FamilyStep key={`${item.id}:${side}`} item={item} side={side} update={update} />}
                    {step === 'shares' && <SharesStep item={item} side={side} update={update} />}
                    {step === 'savings' && <SavingsStep item={item} side={side} update={update} />}
                    {step === 'after' && <AfterStep item={item} side={side} update={update} />}
                </StepsLayout>
            )}
        </div>
    );
};

export default TaxEstate;
