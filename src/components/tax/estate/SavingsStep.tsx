/**
 * Ways to pay less (Epic E60 — TGLA-434, TGLA-438): what they are ready to do, the plan that follows, then everything
 * the law allows, with figures when it fits the file. Only the answers are saved, nothing that is supposed.
 */
import React, { useMemo, useState } from 'react';
import { AlertTriangle, Briefcase, CalendarClock, Gift, HandHeart, HeartHandshake, Home, LineChart, Shield, Users } from 'lucide-react';
import { useEstateText } from '../../../hooks/useEstateText';
import { ESTATE_EFFORTS, ESTATE_GIVINGS, ESTATE_PRIORITIES, type EstateAims, type EstateEffort, type EstateTopic } from '../../../services/tax/estate/estate';
import type { EstatePlan } from '../../../services/tax/estate/estatePlanner';
import { keyOf, type EstateSaving } from '../../../services/tax/estate/estateSavings';
import type { EstateError } from '../../../services/tax/estate/estateSchema';
import { planWords, savingsOf, savingWords, type SavingWords } from '../../../services/tax/estate/estateWords';
import { AdviceBadge, AdviceCard } from '../AdviceCard';
import { FilterPills } from '../FilterPills';
import { Card, Fold, RadioField, readAmount } from '../prepare/shared';
import { ResultRow } from '../rental/fields';
import type { EstateStepProps } from './AssetsStep';
import { DatesCard } from './DatesCard';
import { KindsCard } from './KindsCard';
import { FieldGrid } from './LineForm';
import { SavedField } from './SavedField';

const ICONS: Record<EstateTopic, React.ReactNode> = {
    gifts: <Gift size={16} aria-hidden="true" />,
    property: <Home size={16} aria-hidden="true" />,
    investments: <LineChart size={16} aria-hidden="true" />,
    contracts: <Shield size={16} aria-hidden="true" />,
    partner: <HeartHandshake size={16} aria-hidden="true" />,
    family: <Users size={16} aria-hidden="true" />,
    charity: <HandHeart size={16} aria-hidden="true" />,
    business: <Briefcase size={16} aria-hidden="true" />,
};

type Seen = Pick<EstateStepProps, 'item' | 'side'>;

const Badges: React.FC<Pick<SavingWords, 'badges'>> = ({ badges }) => (
    <>
        {badges.map(({ id, tone, text }) => (
            <AdviceBadge key={id} tone={tone} strong={id === 'saves'}>{id === 'after' && <CalendarClock size={14} aria-hidden="true" />}{text}</AdviceBadge>
        ))}
    </>
);

const Rows: React.FC<Pick<SavingWords, 'rows'>> = ({ rows }) => (
    <dl className="max-w-md space-y-1.5 text-xs">{rows.map((row, index) => <ResultRow key={`${row.label}-${index}`} {...row} />)}</dl>
);

/** `step`: its place in the plan, which says how to do it at once */
const SavingCard: React.FC<Seen & { list: 'plan' | 'ways'; saving: EstateSaving; step?: number }> = ({ item, side, list, saving, step }) => {
    const text = useEstateText(item, side);
    const { title, text: said, how, lose, badges, rows } = savingWords(item, side, saving, text);
    return (
        <li>
            <AdviceCard id={`${list}-${keyOf(saving)}`} icon={ICONS[saving.topic]} title={step ? `${step}. ${title}` : title} level={4} how={how} opened={Boolean(step)}
                legalRef={saving.legalRef} officialUrl={saving.officialUrl}
                badges={<><AdviceBadge tone="neutral">{text.t(`estate:aims.efforts.${saving.effort}.name`)}</AdviceBadge><Badges badges={badges} /></>}>
                <p className="text-xs text-secondary leading-relaxed">{said}</p>
                {rows.length > 0 && <div className="py-2"><Rows rows={rows} /></div>}
                <p className="flex gap-2 text-xs text-secondary leading-relaxed">
                    <AlertTriangle size={14} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{lose}</span>
                </p>
            </AdviceCard>
        </li>
    );
};

/** What the plan depends on, saved as it is answered */
const AimsCard: React.FC<EstateStepProps> = ({ item, side, update }) => {
    const { t } = useEstateText(item, side);
    const { file: { aims = {}, partner } } = item;
    const say = (answer: EstateAims): Promise<EstateError | null> => update(({ aims: said, ...file }) => ({ ...file, aims: { ...said, ...answer } }));
    const optionsOf = <T extends string>(question: string, values: readonly T[]): Array<{ value: T; label: string; hint: string }> =>
        values.map(value => ({ value, label: t(`estate:aims.${question}.${value}.name`), hint: t(`estate:aims.${question}.${value}.hint`) }));
    const keepAside = async (typed: string): Promise<EstateError | null> => {
        const keep = readAmount(typed);
        return keep === null ? 'invalid_amount' : say({ keep });
    };
    return (
        <Card id="estate-aims" title={t('estate:aims.title')} intro={t('estate:aims.intro')}>
            <RadioField label={t('estate:aims.effort')} value={aims.effort} onChange={effort => { void say({ effort }); }} options={optionsOf('efforts', ESTATE_EFFORTS)} />
            <RadioField label={t('estate:aims.giving')} value={aims.giving} onChange={giving => { void say({ giving }); }} options={optionsOf('givings', ESTATE_GIVINGS)} />
            {aims.giving === 'for_good' && (
                <FieldGrid><SavedField label={t('estate:aims.keep')} type="amount" hint={t('estate:aims.keepHint')} value={aims.keep === undefined ? '' : String(aims.keep)} onSave={keepAside} /></FieldGrid>
            )}
            {partner && <RadioField label={t('estate:aims.first')} value={aims.first ?? 'tax'} onChange={first => { void say({ first }); }} options={optionsOf('firsts', ESTATE_PRIORITIES)} />}
        </Card>
    );
};

/** What to do, in order, and why the rest is not in it */
const PlanPart: React.FC<Seen & { plan: EstatePlan | null; note: string }> = ({ item, side, plan, note }) => {
    const text = useEstateText(item, side);
    const { t } = text;
    const { badges, rows, leftOut } = plan ? planWords(item, side, plan, text) : { badges: [], rows: [], leftOut: [] };
    const steps = plan?.steps ?? [];
    return (
        <Card plain id="estate-plan" title={t('estate:plan.title')} intro={t(`estate:${note}`)}>
            {steps.length > 0 && (
                <>
                    <div className="space-y-3 rounded-2xl border border-subtle bg-card p-5">
                        <div className="flex flex-wrap gap-2"><Badges badges={badges} /></div>
                        <Rows rows={rows} />
                    </div>
                    <ol className="space-y-4">{steps.map((saving, index) => <SavingCard key={keyOf(saving)} list="plan" item={item} side={side} saving={saving} step={index + 1} />)}</ol>
                </>
            )}
            {leftOut.length > 0 && (
                <Fold title={`${t('estate:plan.leftOut')} (${leftOut.length})`}>
                    <p className="mb-2 text-xs text-secondary">{t('estate:plan.leftOutIntro')}</p>
                    <ul className="divide-y divide-subtle rounded-2xl border border-subtle bg-card px-5 text-xs">
                        {leftOut.map(({ key, title, why, effect }) => (
                            <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                                <span className="font-medium text-primary">{title}</span>
                                <span className="text-secondary tabular-nums">{[why, effect].filter(Boolean).join(' · ')}</span>
                            </li>
                        ))}
                    </ul>
                </Fold>
            )}
        </Card>
    );
};

const LEVELS = ['all', ...ESTATE_EFFORTS] as const;

/** Everything the law allows: what fits the file first, worked out alone. */
const WaysPart: React.FC<Seen & { savings: readonly EstateSaving[]; others: readonly EstateSaving[]; planned: boolean }> = ({ item, side, savings, others, planned }) => {
    const { t } = useEstateText(item, side);
    const [level, setLevel] = useState<'all' | EstateEffort>('all');
    const groups = [{ id: 'fits', ways: savings, open: !planned }, { id: 'others', ways: others, open: false }].map(group => ({ ...group, ways: group.ways.filter(({ effort }) => level === 'all' || effort === level) }));
    return (
        <Card plain id="estate-ways" title={t('estate:ways.title')} intro={t('estate:ways.intro')}>
            <FilterPills label={t('estate:ways.filter')} current={level} onPick={setLevel} options={LEVELS.map(id => ({ id, label: t(id === 'all' ? 'estate:ways.all' : `estate:aims.efforts.${id}.name`) }))} />
            {groups.filter(({ ways }) => ways.length > 0).map(({ id, ways, open }) => (
                <Fold key={id} title={`${t(`estate:ways.${id}`)} (${ways.length})`} open={open}>
                    <ul className="space-y-4">{ways.map(saving => <SavingCard key={keyOf(saving)} list="ways" item={item} side={side} saving={saving} />)}</ul>
                </Fold>
            ))}
        </Card>
    );
};

export const SavingsStep: React.FC<EstateStepProps> = ({ item, side, update }) => {
    const { t, spec, money } = useEstateText(item, side);
    const { file } = item;
    const { tax, savings, others, plan, note } = useMemo(() => savingsOf(spec, file, side), [spec, file, side]);
    const said = <p className="rounded-2xl border border-subtle bg-card p-5 text-sm text-secondary">{t(`estate:${note}`)}</p>;
    if (note === 'savings.past') {
        return (
            <>
                {said}
                <ul className="space-y-4">{[...savings, ...others].map(way => <SavingCard key={keyOf(way)} list="ways" item={item} side={side} saving={way} />)}</ul>
            </>
        );
    }
    return (
        <>
            <dl className="rounded-2xl border border-subtle bg-card p-5">
                <dt className="text-xs text-secondary">{t(file.partner ? 'estate:savings.taxBoth' : 'estate:savings.taxToday')}</dt>
                <dd className="mt-1 text-2xl font-bold tabular-nums text-primary">{money(tax)}</dd>
            </dl>
            {note === 'plan.noTax' ? said : (
                <>
                    <AimsCard item={item} side={side} update={update} />
                    <PlanPart item={item} side={side} plan={plan} note={note} />
                </>
            )}
            <DatesCard item={item} side={side} />
            <KindsCard item={item} side={side} savings={savings} others={others} />
            <WaysPart item={item} side={side} savings={savings} others={others} planned={Boolean(plan)} />
        </>
    );
};
