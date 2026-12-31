/** What the family has to do after a death, in order, with the last day for each step (Epic E60 — TGLA-435). */
import React, { useMemo } from 'react';
import { useEstateText } from '../../../hooks/useEstateText';
import { viewOf } from '../../../services/tax/estate/estate';
import { taskWords } from '../../../services/tax/estate/estateWords';
import { AdviceBadge } from '../AdviceCard';
import { OfficialLink } from '../prepare/shared';
import type { EstateStepProps } from './AssetsStep';
import { DeathDay } from './DeathDay';

export const AfterStep: React.FC<EstateStepProps> = ({ item, side, update }) => {
    const text = useEstateText(item, side);
    const { t, spec, day } = text;
    const { file } = item;
    const tasks = useMemo(() => {
        const view = viewOf(file, side, day);
        return spec.tasks(view, spec.estimate(view));
    }, [spec, file, side, day]);
    return (
        <>
            <DeathDay item={item} side={side} update={update} />
            <ol className="space-y-4">
                {tasks.map(task => ({ ...task, words: taskWords(file, task, text) })).map(({ id, legalRef, officialUrl, words }) => (
                    <li key={id} className="space-y-2 rounded-2xl border border-subtle bg-card p-5">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-primary">{words.title}</h3>
                            <AdviceBadge tone="neutral">{words.when}</AdviceBadge>
                            {words.deadline && <AdviceBadge tone={words.deadline.passed ? 'warning' : 'brand'} strong>{words.deadline.text}</AdviceBadge>}
                        </div>
                        <p className="text-xs text-secondary leading-relaxed">{words.text}</p>
                        <div className="flex flex-wrap items-center gap-3">
                            <OfficialLink href={officialUrl}>{t('tax:optimization.officialSource')}</OfficialLink>
                            {legalRef && <span className="text-xs text-tertiary">{legalRef}</span>}
                        </div>
                    </li>
                ))}
            </ol>
        </>
    );
};
