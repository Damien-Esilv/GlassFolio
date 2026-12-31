/**
 * The State's own calculator, to check the first death with (Epic E60 — TGLA-439). One opens filled in, on a click that
 * says what it sends; the other asks one question after the other: here are the answers, to copy.
 */
import React from 'react';
import { ExternalLink } from 'lucide-react';
import { useEstateText } from '../../../hooks/useEstateText';
import { isDesktopApp } from '../../../services/desktop/desktopService';
import { viewOf, type DeathEstimate, type OfficialCheck as Check } from '../../../services/tax/estate/estate';
import Button from '../../Button';
import { CopyButton } from '../../ui/CopyButton';
import { Card, OfficialLink } from '../prepare/shared';
import { ResultRow } from '../rental/fields';
import type { EstateStepProps } from './AssetsStep';

type Seen = Pick<EstateStepProps, 'item' | 'side'>;
type Checked = Seen & { death: DeathEstimate };

/** One heir at a time */
const Forms: React.FC<Checked & { url: string; forms: NonNullable<Check['forms']> }> = ({ item, side, death, url, forms }) => {
    const { t, money, person } = useEstateText(item, side);
    // The desktop app hands links over to the browser: a form would get there empty
    const fills = !isDesktopApp();
    const taxOf = (id: string): number | undefined => death.heirs.find(({ personId }) => personId === id)?.tax;
    return (
        <>
            <ul className="divide-y divide-subtle">
                {forms.map(({ personId, amount, fields, result }) => {
                    const tax = taxOf(personId) ?? result;
                    return (
                        <li key={personId} className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 py-3">
                            <div className="w-full max-w-sm space-y-1.5">
                                <h4 className="text-sm font-semibold text-primary break-words">{person(personId)}</h4>
                                <dl className="space-y-1.5 text-xs">
                                    <ResultRow label={t('estate:calc.base')} value={money(amount)} />
                                    <ResultRow label={t('estate:official.expected')} value={money(result)} strong />
                                </dl>
                                {tax !== result && <p className="text-xs text-secondary leading-relaxed">{t('estate:official.inAll', { tax: money(tax) })}</p>}
                            </div>
                            {fills && (
                                <form action={url} method="post" target="_blank" rel="noopener noreferrer">
                                    {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
                                    <Button type="submit" variant="secondary" aria-label={t('estate:official.fillFor', { name: person(personId) })}>{t('estate:official.fill')}<ExternalLink size={16} aria-hidden="true" /></Button>
                                </form>
                            )}
                        </li>
                    );
                })}
            </ul>
            <p className="text-xs text-secondary leading-relaxed">{t(`estate:official.${fills ? 'sent' : 'typed'}`, { site: siteOf(url) })}</p>
        </>
    );
};

/** One question after the other */
const Answers: React.FC<Seen & { answers: NonNullable<Check['answers']> }> = ({ item, side, answers }) => {
    const { t, money, date } = useEstateText(item, side);
    return (
        <ol className="divide-y divide-subtle text-sm">
            {answers.map(({ key, say, value }) => {
                const question = t(`estate:official.answers.${key}`);
                const answer = say && t(`estate:official.${say}`);
                const amount = typeof value === 'number' ? money(value) : value && date(value);
                return (
                    <li key={key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
                        <span className="text-secondary">{question}</span>
                        <span className="ml-auto flex items-center gap-3 font-medium tabular-nums text-primary">
                            {answer && amount ? t('estate:official.then', { answer, amount }) : answer ?? amount}
                            {typeof value === 'number' && <CopyButton text={String(value)} label={t('estate:official.copy', { question })} />}
                        </span>
                    </li>
                );
            })}
        </ol>
    );
};

const siteOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

export const OfficialCheck: React.FC<Checked> = ({ item, side, death }) => {
    const { t, spec, day, money } = useEstateText(item, side);
    const { url, forms, answers, result } = spec.official(viewOf(item.file, side, day), death);
    return (
        <Card id="estate-official" title={t('estate:official.title')} intro={t(`estate:official.${answers ? 'asks' : forms ? 'forms' : 'nothing'}`, { site: siteOf(url) })}>
            {forms && <Forms item={item} side={side} death={death} url={url} forms={forms} />}
            {answers && <Answers item={item} side={side} answers={answers} />}
            {result !== undefined && (
                <div className="space-y-1.5">
                    <dl className="text-sm"><ResultRow label={t('estate:official.value')} value={money(result)} strong /></dl>
                    <p className="text-xs text-secondary leading-relaxed">{t('estate:official.valueHint')}</p>
                </div>
            )}
            {(forms || answers) && <p className="text-xs text-secondary leading-relaxed">{t('estate:official.differs')}</p>}
            <OfficialLink href={url}>{t('estate:official.open')}</OfficialLink>
        </Card>
    );
};
