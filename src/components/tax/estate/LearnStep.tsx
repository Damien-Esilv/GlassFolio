/** What someone who knows nothing of the subject needs (Epic E60 — TGLA-439): where the file stands, a few plain sentences, the words of the law. */
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Coins, Compass, HelpCircle, Percent, TriangleAlert, Users } from 'lucide-react';
import { useEstateDates } from '../../../hooks/useEstateDates';
import { useEstateText } from '../../../hooks/useEstateText';
import { wealthOf } from '../../../services/tax/estate/estate';
import { hasHappened, whoOf } from '../../../services/tax/estate/estateService';
import { estateTopic, planWords, savingsOf } from '../../../services/tax/estate/estateWords';
import Button from '../../Button';
import { Card, LineList } from '../prepare/shared';
import type { EstateStepProps } from './AssetsStep';

type NextStep = 'assets' | 'family' | 'savings' | 'after';
type LearnProps = Pick<EstateStepProps, 'item' | 'side'> & { goTo: (step: NextStep) => void };

const SECTIONS = { what: HelpCircle, who: Users, tax: Percent, less: Coins, traps: TriangleAlert, start: Compass } as const;

/** Where the file stands, and the one thing to do next */
const Brief: React.FC<LearnProps> = ({ item, side, goTo }) => {
    const text = useEstateText(item, side);
    const { t, spec, money } = text;
    const { file } = item;
    const { tax, plan } = useMemo(() => savingsOf(spec, file, side), [spec, file, side]);
    const [nearest] = useEstateDates(item, side);
    const { assets, contracts, net } = wealthOf(file);
    const today = { label: t(file.partner ? 'estate:savings.taxBoth' : 'estate:savings.taxToday'), value: money(tax) };
    const next: NextStep | undefined = assets + contracts === 0 ? 'assets' : file.people.length === 0 && !file.partner ? 'family' : hasHappened(file) ? 'after' : tax > 0 && !plan ? 'savings' : undefined;
    const figures = [{ label: t('estate:summary.net'), value: money(net) }, ...(plan && plan.steps.length > 0 ? planWords(item, side, plan, text).taxes : [today])];
    return (
        <Card id="estate-brief" title={t('estate:learn.brief')}>
            <dl className="flex flex-wrap gap-x-10 gap-y-3">
                {figures.map(({ label, value }) => (
                    <div key={label}>
                        <dt className="text-xs text-secondary">{label}</dt>
                        <dd className="mt-1 text-2xl font-bold tabular-nums text-primary">{value}</dd>
                    </div>
                ))}
            </dl>
            {nearest && (
                <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-t border-subtle pt-4">
                    <div>
                        <p className="text-xs text-secondary">{t('estate:dates.next')}</p>
                        <p className="mt-1 text-sm font-medium text-primary">{nearest.text.title}</p>
                        {nearest.text.due && <p className="text-xs text-secondary">{nearest.text.due}</p>}
                    </div>
                    <Link to={`/tax/estate?step=savings&who=${whoOf(item.id, side)}#estate-dates`} className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">{t('estate:dates.all')}<ArrowRight size={14} aria-hidden="true" /></Link>
                </div>
            )}
            {next && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-4">
                    <p className="text-sm text-secondary">{t(`estate:learn.next.${next}.text`)}</p>
                    <Button variant="secondary" onClick={() => goTo(next)}>{t(`estate:learn.next.${next}.go`)}<ArrowRight size={16} aria-hidden="true" /></Button>
                </div>
            )}
        </Card>
    );
};

export const LearnStep: React.FC<LearnProps> = ({ item, side, goTo }) => {
    const { t, params, spec, day } = useEstateText(item, side);
    const { jurisdiction } = item.file;
    const topic = useMemo(() => estateTopic(jurisdiction, day), [jurisdiction, day]);
    const figures = params(topic?.params);
    return (
        <>
            <Brief item={item} side={side} goTo={goTo} />
            <div className="grid gap-4 md:grid-cols-2">
                {Object.entries(SECTIONS).map(([id, Icon]) => (
                    <section key={id} aria-labelledby={`estate-learn-${id}`} className="space-y-3 rounded-2xl border border-subtle bg-card p-5">
                        <h3 id={`estate-learn-${id}`} className="flex items-center gap-2 text-sm font-semibold text-primary"><Icon size={16} className="text-brand" aria-hidden="true" />{t(`estate:learn.sections.${id}`)}</h3>
                        <LineList text={t(`estate:learn.${jurisdiction}.${id}`, figures)} ordered={id === 'start'} />
                    </section>
                ))}
            </div>
            <Card id="estate-words" title={t('estate:learn.wordsTitle')}>
                <dl className="grid gap-x-8 gap-y-4 md:grid-cols-2">
                    {spec.words.map(word => (
                        <div key={word}>
                            <dt className="text-sm font-medium text-primary">{t(`estate:learn.words.${word}.name`)}</dt>
                            <dd className="mt-0.5 text-sm text-secondary leading-relaxed">{t(`estate:learn.words.${word}.meaning`)}</dd>
                        </div>
                    ))}
                </dl>
                {topic && <Link to={`/tax/guide?topic=${topic.id}`} className="inline-flex items-center gap-1 text-xs text-brand hover:underline">{t('estate:learn.full')}<ArrowRight size={14} aria-hidden="true" /></Link>}
            </Card>
        </>
    );
};
