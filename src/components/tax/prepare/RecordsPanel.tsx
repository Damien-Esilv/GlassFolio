/** The papers that prove the return, how long to keep each one, and which are already put away (TGLA-403). */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { declarationService, type PreparedDeclaration } from '../../../services/tax/declaration/declarationService';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import type { RecordToKeep } from '../../../services/tax/records/records';
import { formatLocalizedDay } from '../../../utils/date';
import { Card, CHECKBOX_CLASS, OfficialLink } from './shared';

export const RecordsPanel: React.FC<{ prepared: PreparedDeclaration; onChange: () => void }> = ({ prepared: { declaration, records, returnId }, onChange }) => {
    const { t, i18n } = useTranslation();
    const { jurisdiction, taxYear } = declaration;
    const [saving, setSaving] = useState<string | null>(null);
    if (records.length === 0) return null;
    const today = new Date().toISOString().slice(0, 10);

    const tick = async ({ id, kept }: RecordToKeep): Promise<void> => {
        setSaving(id);
        try {
            await declarationService.keepRecord(jurisdiction, taxYear, id, !kept, returnId);
            onChange();
        } finally {
            setSaving(null);
        }
    };
    const term = ({ term: kind, until }: RecordToKeep): string => {
        const date = until ? formatLocalizedDay(until, i18n.language, 'long') : '';
        return until && until < today ? t('tax:records.expired', { date }) : t(`tax:records.terms.${kind}`, until ? { date } : {});
    };

    return (
        <Card id="prepare-records" title={t('tax:records.title')} intro={t('tax:records.intro')}>
            <p role="status" className="text-xs font-medium tabular-nums text-secondary">{t('tax:records.progress', { done: records.filter(({ kept }) => kept).length, total: records.length })}</p>
            <ul className="divide-y divide-subtle">
                {records.map(record => (
                    <li key={record.id} className="py-3">
                        <label className="flex cursor-pointer items-start gap-3">
                            <input type="checkbox" checked={record.kept} disabled={saving === record.id} onChange={() => { void tick(record); }} className={CHECKBOX_CLASS} />
                            <span className="min-w-0 space-y-0.5">
                                <span className="block text-sm font-medium text-primary">{t(`tax:records.items.${record.id}.title`)}</span>
                                <span className="block text-xs leading-relaxed text-secondary">{t(`tax:records.items.${record.id}.why`)}</span>
                                {record.names.length > 0 && <span className="block text-xs text-secondary">{t('tax:records.from', { names: record.names.join(', ') })}</span>}
                                <span className="block text-xs text-tertiary">{term(record)}</span>
                            </span>
                        </label>
                    </li>
                ))}
            </ul>
            <OfficialLink href={getJurisdiction(jurisdiction).declaration.records.officialUrl}>{t('tax:records.official')}</OfficialLink>
        </Card>
    );
};
