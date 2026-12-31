/** Who receives what when someone dies, the tax, and what is left of it; then the death of the survivor (Epic E60 — TGLA-433). */
import React, { useMemo } from 'react';
import { useEstateText } from '../../../hooks/useEstateText';
import { estimateEstate, otherSide, totalTax, wealthOf, type DeathEstimate, type EstateLine, type EstateSide, type HeirEstimate } from '../../../services/tax/estate/estate';
import type { EstateCase } from '../../../services/tax/estate/estateService';
import { sayLine } from '../../../services/tax/estate/estateWords';
import { Card, Fold, NoteList } from '../prepare/shared';
import { ResultRow } from '../rental/fields';
import type { EstateStepProps } from './AssetsStep';
import { DeathDay } from './DeathDay';
import { OfficialCheck } from './OfficialCheck';

type Seen = { item: EstateCase; side: EstateSide };

/** Amounts one below the other */
const Lines: React.FC<Seen & { group: 'figures' | 'received' | 'calc'; lines: readonly EstateLine[] }> = ({ item, side, group, lines }) => {
    const text = useEstateText(item, side);
    return (
        <dl className="space-y-1.5 text-xs">
            {lines.map((line, index) => <ResultRow key={`${line.key}-${index}`} label={sayLine(group, line, text)} value={text.money(line.amount)} />)}
        </dl>
    );
};

const Heir: React.FC<Seen & { heir: HeirEstimate }> = ({ item, side, heir }) => {
    const { t, money, person } = useEstateText(item, side);
    const { personId, received, steps, exempt, total, tax } = heir;
    return (
        <li className="space-y-3 rounded-xl border border-subtle p-4">
            <div>
                <h4 className="text-sm font-semibold text-primary break-words">{person(personId)}</h4>
                {received.length === 1 && <p className="text-xs text-secondary">{t(`estate:received.${received[0].key}`)}</p>}
            </div>
            <dl className="space-y-1.5 text-sm">
                <ResultRow label={t('estate:shares.receives')} value={money(total)} />
                <ResultRow label={t('estate:shares.owes')} value={money(tax)} />
                <ResultRow label={t('estate:shares.keeps')} value={money(total - tax)} strong />
            </dl>
            {received.length > 1 && <Lines item={item} side={side} group="received" lines={received} />}
            {exempt && <p className="text-xs text-secondary">{t(`estate:exempt.${exempt}`)}</p>}
            {!exempt && steps.length > 0 && (
                <Fold title={t('estate:shares.details')}><Lines item={item} side={side} group="calc" lines={steps} /></Fold>
            )}
        </li>
    );
};

/** One death. `side`: the one who dies, whose partner is called by name among those who receive. */
const DeathCard: React.FC<Seen & { id: string; title: string; intro?: string; death: DeathEstimate }> = ({ item, side, id, title, intro, death }) => {
    const text = useEstateText(item, side);
    const { t, money } = text;
    const me = item.self ? death.heirs.find(({ personId }) => personId === item.self) : undefined;
    return (
        <Card id={id} title={title} intro={intro}>
            {me && <p className="rounded-xl bg-subtle/50 p-4 text-sm text-primary">{t('estate:shares.you', { received: money(me.total), tax: money(me.tax), kept: money(me.total - me.tax) })}</p>}
            <dl className="flex flex-wrap gap-x-8 gap-y-3">
                {([['total', death.total], ['tax', death.tax]] as const).map(([key, amount]) => (
                    <div key={key}>
                        <dt className="text-xs text-secondary">{t(`estate:shares.${key}`)}</dt>
                        <dd className="text-lg font-bold tabular-nums text-primary">{money(amount)}</dd>
                    </div>
                ))}
            </dl>
            {death.heirs.length > 0 && <ul className="grid gap-3 md:grid-cols-2">{death.heirs.map(heir => <Heir key={heir.personId} item={item} side={side} heir={heir} />)}</ul>}
            <NoteList notes={death.notes.map(note => ({ ...note, text: sayLine('notes', note, text) }))} />
            {death.figures.length > 0 && (
                <Fold title={t('estate:shares.base')} className="max-w-md"><Lines item={item} side={side} group="figures" lines={death.figures} /></Fold>
            )}
        </Card>
    );
};

export const SharesStep: React.FC<EstateStepProps> = ({ item, side, update }) => {
    const { t, spec, day, money, member } = useEstateText(item, side);
    const { file } = item;
    const estimate = useMemo(() => estimateEstate(spec, file, side, day), [spec, file, side, day]);
    const { assets, contracts } = wealthOf(file);
    const survivor = otherSide(side);
    return (
        <>
            <DeathDay item={item} side={side} update={update} />
            {assets + contracts === 0 ? <p className="rounded-2xl border border-subtle bg-card p-5 text-sm text-secondary">{t('estate:shares.nothing')}</p> : (
                <>
                    {estimate.second && (
                        <dl className="rounded-2xl border border-subtle bg-card p-5">
                            <dt className="text-xs text-secondary">{t('estate:shares.taxBoth')}</dt>
                            <dd className="mt-1 text-2xl font-bold tabular-nums text-primary">{money(totalTax(estimate))}</dd>
                        </dl>
                    )}
                    <DeathCard item={item} side={side} id="estate-first" title={t(estimate.second ? 'estate:shares.first' : 'estate:shares.only', { name: member(side) })} death={estimate.first}
                        intro={file.union === 'married' && file.regime === 'universal' ? t('estate:shares.passed') : undefined} />
                    {estimate.second && <DeathCard item={item} side={survivor} id="estate-second" title={t('estate:shares.second', { name: member(survivor) })} intro={t('estate:shares.secondIntro')} death={estimate.second} />}
                    <OfficialCheck item={item} side={side} death={estimate.first} />
                </>
            )}
        </>
    );
};
