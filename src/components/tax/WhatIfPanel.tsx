/**
 * « What if… » (TGLA-400): a union, a child or a retirement payment, and what it would change for the year shown. The
 * country says which questions it answers; nothing typed here is saved.
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Baby, ExternalLink, HeartHandshake, Info, PiggyBank } from 'lucide-react';
import type { FiscalProfile } from '../../types/types.backend';
import type { WhatIfBlock, WhatIfKind, WhatIfRequest, WhatIfResult } from '../../services/tax/whatIf/whatIf';
import { whatIfService } from '../../services/tax/whatIf/whatIfService';
import Button from '../Button';
import { AmountField, FIELD_CLASS, ResultRow } from './rental/fields';
import { useReportFormat } from './TaxReportView';

const ICONS: Record<WhatIfKind, React.ReactNode> = {
    union: <HeartHandshake size={16} aria-hidden="true" />,
    child: <Baby size={16} aria-hidden="true" />,
    retirement: <PiggyBank size={16} aria-hidden="true" />,
};
const CHILDREN = [1, 2, 3, 4, 5] as const;
/** Settled in « Prepare my return », where the household and the income of the year are entered */
const SETTLED_THERE: ReadonlySet<WhatIfBlock> = new Set<WhatIfBlock>(['incomeMissing', 'householdMissing', 'attached']);

const Answer: React.FC<{ result: Extract<WhatIfResult, { status: 'done' }> }> = ({ result }) => {
    const { t } = useTranslation();
    const { money, params } = useReportFormat(result.currency, { wholeAmounts: true });
    const { before, after, received, gain, facts, officialUrl, kind } = result;
    return (
        <div className="rounded-xl border border-subtle bg-subtle/40 p-4 space-y-4" aria-live="polite">
            <p className={`text-lg font-bold ${gain > 0 ? 'text-positive' : gain < 0 ? 'text-negative' : 'text-primary'}`}>
                {gain === 0 ? t('tax:whatIf.same') : t(gain > 0 ? 'tax:whatIf.gain' : 'tax:whatIf.cost', { amount: money(Math.abs(gain)) })}
            </p>
            <dl className="space-y-1.5 text-sm max-w-md">
                <ResultRow label={t(`tax:whatIf.kinds.${kind}.before`)} value={money(before)} />
                <ResultRow label={t(`tax:whatIf.kinds.${kind}.after`)} value={money(after)} />
                {received !== undefined && received > 0 && <ResultRow label={t(`tax:whatIf.kinds.${kind}.received`)} value={money(received)} />}
            </dl>
            <ul className="space-y-2">
                {facts.map(({ key, params: values, tone }) => (
                    <li key={key} className="flex gap-2 text-xs text-secondary leading-relaxed">
                        {tone === 'warning'
                            ? <AlertTriangle size={14} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                            : <Info size={14} className="text-tertiary shrink-0 mt-0.5" aria-hidden="true" />}
                        <span>{t(`tax:whatIf.facts.${key}`, params(values))}</span>
                    </li>
                ))}
            </ul>
            {officialUrl && (
                <a href={officialUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary">
                    <ExternalLink size={14} aria-hidden="true" />
                    {t('tax:optimization.officialSource')}
                </a>
            )}
        </div>
    );
};

export const WhatIfPanel: React.FC<{ taxYear: string; profile: FiscalProfile }> = ({ taxYear, profile }) => {
    const { t } = useTranslation();
    const kinds = useMemo(() => whatIfService.kinds(profile), [profile]);
    const partnerKnown = useMemo(() => whatIfService.knowsPartnerIncome(taxYear, profile), [taxYear, profile]);
    const [chosen, setChosen] = useState<WhatIfKind | null>(null);
    const [partnerIncome, setPartnerIncome] = useState<number | undefined>(undefined);
    const [children, setChildren] = useState<number>(CHILDREN[0]);
    const [payment, setPayment] = useState<number | undefined>(undefined);
    const [result, setResult] = useState<WhatIfResult | 'failed' | null>(null);
    const [busy, setBusy] = useState(false);

    if (kinds.length === 0) return null;
    const kind = chosen ?? kinds[0];
    const change = <T,>(set: (value: T) => void) => (value: T): void => {
        set(value);
        setResult(null);
    };
    const request: WhatIfRequest = kind === 'union' ? { kind, ...(partnerKnown || partnerIncome === undefined ? {} : { partnerIncome }) }
        : kind === 'child' ? { kind, children }
            : { kind, payment: payment ?? 0 };
    const ready = kind === 'union' ? partnerKnown || partnerIncome !== undefined : kind === 'child' || (payment ?? 0) > 0;

    const compute = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        setBusy(true);
        try {
            setResult(await whatIfService.simulate(taxYear, profile, request));
        } catch {
            setResult('failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section className="rounded-2xl bg-card border border-subtle p-6 space-y-4" aria-labelledby="what-if">
            <div>
                <h2 id="what-if" className="text-lg font-bold text-primary">{t('tax:whatIf.title')}</h2>
                <p className="text-xs text-secondary">{t('tax:whatIf.subtitle', { year: taxYear })}</p>
            </div>

            <div role="group" aria-label={t('tax:whatIf.title')} className="flex flex-wrap gap-2">
                {kinds.map(item => (
                    <button
                        key={item}
                        type="button"
                        aria-pressed={item === kind}
                        onClick={() => change(setChosen)(item)}
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors duration-150 ${item === kind ? 'border-brand bg-brand/10 text-brand' : 'border-subtle text-secondary hover:text-primary hover:bg-subtle'}`}
                    >
                        {ICONS[item]}
                        {t(`tax:whatIf.kinds.${item}.label`)}
                    </button>
                ))}
            </div>

            <form onSubmit={compute} className="flex flex-wrap items-end gap-3">
                {kind === 'union' && !partnerKnown && <AmountField label={t('tax:whatIf.partnerIncome')} value={partnerIncome} onChange={change(setPartnerIncome)} step={1000} />}
                {kind === 'child' && (
                    <label className="flex flex-col gap-1 text-xs text-secondary">
                        {t('tax:whatIf.children')}
                        <select value={children} onChange={event => change(setChildren)(Number(event.target.value))} className={FIELD_CLASS}>
                            {CHILDREN.map(count => <option key={count} value={count}>{count}</option>)}
                        </select>
                    </label>
                )}
                {kind === 'retirement' && <AmountField label={t('tax:whatIf.payment')} value={payment} onChange={change(setPayment)} step={500} />}
                <Button type="submit" isLoading={busy} disabled={busy || !ready}>{t('tax:whatIf.compute')}</Button>
            </form>
            <p className="text-xs text-tertiary">{t(`tax:whatIf.kinds.${kind}.hint`)}</p>

            {result === 'failed' && <p role="alert" className="rounded-xl border border-negative/30 bg-negative/5 p-4 text-sm text-negative">{t('tax:report.failed')}</p>}
            {result && result !== 'failed' && result.status === 'blocked' && (
                <div role="status" className="rounded-xl bg-warning/10 border border-warning/30 p-4 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-primary">{t(`tax:whatIf.blocked.${result.reason}`)}</p>
                    {SETTLED_THERE.has(result.reason) && (
                        <Link to={`/tax/prepare?year=${encodeURIComponent(taxYear)}`} className="text-xs font-semibold text-brand hover:underline">{t('tax:whatIf.complete')}</Link>
                    )}
                </div>
            )}
            {result && result !== 'failed' && result.status === 'done' && <Answer result={result} />}
        </section>
    );
};
