/** « Estimate, 4 points to check » or « Prepared on … », with the way to the page (Epic E58 — TGLA-384). */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle, ClipboardCheck } from 'lucide-react';
import { useDeclaration } from '../../../hooks/useDeclaration';
import type { FiscalProfile } from '../../../types/types.backend';
import { formatLocalizedDay } from '../../../utils/date';

export const DeclarationStatus: React.FC<{ taxYear: string; profile: FiscalProfile }> = ({ taxYear, profile }) => {
    const { t, i18n } = useTranslation();
    const { prepared } = useDeclaration(taxYear, profile, true);
    if (!prepared || prepared.declaration.taxYear !== taxYear) return null;
    const { progress: { state, toCheck, completedAt }, returns } = prepared;
    const done = returns.filter(item => item.state === 'ready').length;
    // A year with two returns is ready once both are
    const ready = state === 'ready' && completedAt && (returns.length === 1 || done === returns.length);
    const text = !ready && done > 0 ? t('tax:prepare.state.returnsReady', { count: done, total: returns.length })
        : ready ? t('tax:prepare.summary.ready', { date: formatLocalizedDay(completedAt, i18n.language) })
        : toCheck > 0 ? t('tax:prepare.state.toCheck', { count: toCheck }) : t('tax:prepare.state.estimate');
    return (
        <div className="flex flex-col gap-3 rounded-2xl border border-subtle bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-3 text-sm text-primary">
                {ready ? <CheckCircle size={18} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" /> : <ClipboardCheck size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />}
                {text}
            </p>
            <Link to={`/tax/prepare?year=${encodeURIComponent(taxYear)}`} className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-brand hover:underline">
                {t(state === 'none' ? 'tax:prepare.title' : ready ? 'tax:prepare.state.reopen' : 'tax:prepare.state.resume')}
                <ArrowRight size={14} aria-hidden="true" />
            </Link>
        </div>
    );
};
