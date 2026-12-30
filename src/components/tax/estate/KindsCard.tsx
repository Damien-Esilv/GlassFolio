/** Each kind of asset on its own (Epic E60 — TGLA-441): the tax it adds, what becomes of it, the trap to avoid and what can be done. */
import React from 'react';
import { ChevronDown } from 'lucide-react';
import { useEstateText } from '../../../hooks/useEstateText';
import { NOTICEABLE } from '../../../services/tax/estate/estateSavings';
import { kindsWords, type KindWords, type Savings } from '../../../services/tax/estate/estateWords';
import { Card, Fold, OfficialLink } from '../prepare/shared';
import type { EstateStepProps } from './AssetsStep';

type Seen = Pick<EstateStepProps, 'item' | 'side'>;

const KindRow: React.FC<Seen & { words: KindWords }> = ({ item, side, words: { name, value, tax, death, avoid, ways, legalRef, officialUrl } }) => {
    const { t, money } = useEstateText(item, side);
    return (
        <li>
            <details className="group">
                <summary className="flex cursor-pointer list-none items-start gap-2 rounded py-3 text-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden">
                    <ChevronDown size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-tertiary transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                    <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
                        <span className="font-medium text-primary">{name}{value !== undefined && <span className="block text-xs font-normal tabular-nums text-secondary">{money(value)}</span>}</span>
                        {tax !== undefined && <span className={`text-xs tabular-nums ${tax < NOTICEABLE ? 'text-secondary' : 'font-medium text-primary'}`}>{tax < NOTICEABLE ? t('estate:byKind.addsNothing') : t('estate:byKind.adds', { amount: money(tax) })}</span>}
                    </span>
                </summary>
                <div className="space-y-3 pb-4 pl-6 text-xs leading-relaxed">
                    <dl className="space-y-3">
                        {([['death', death], ['avoid', avoid]] as const).map(([part, said]) => (
                            <div key={part}>
                                <dt className="font-medium text-primary">{t(`estate:byKind.${part}`)}</dt>
                                <dd className="text-secondary">{said}</dd>
                            </div>
                        ))}
                        {ways.length > 0 && (
                            <div>
                                <dt className="font-medium text-primary">{t('estate:byKind.ways')}</dt>
                                <dd>
                                    <ul className="divide-y divide-subtle">
                                        {ways.map(({ key, title, effect }) => (
                                            <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-1.5 text-secondary">
                                                <span>{title}</span>{effect && <span className="font-medium tabular-nums text-primary">{effect}</span>}
                                            </li>
                                        ))}
                                    </ul>
                                </dd>
                            </div>
                        )}
                    </dl>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-tertiary"><OfficialLink href={officialUrl}>{t('tax:optimization.officialSource')}</OfficialLink><span>{legalRef}</span></p>
                </div>
            </details>
        </li>
    );
};

export const KindsCard: React.FC<Seen & Pick<Savings, 'savings' | 'others'>> = ({ item, side, savings, others: explained }) => {
    const text = useEstateText(item, side);
    const { owned, others } = kindsWords(item, side, { savings, others: explained }, text);
    const list = (some: readonly KindWords[]): React.ReactNode => <ul className="divide-y divide-subtle">{some.map(words => <KindRow key={words.kind} item={item} side={side} words={words} />)}</ul>;
    return (
        <Card id="estate-kinds" title={text.t('estate:byKind.title')} intro={text.t('estate:byKind.intro')}>
            {owned.length > 0 && list(owned)}
            {others.length > 0 && <Fold title={`${text.t('estate:byKind.others')} (${others.length})`}>{list(others)}</Fold>}
        </Card>
    );
};
