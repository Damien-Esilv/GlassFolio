/**
 * What earned money over the year, one line each (Epic E58 — TGLA-384, shared since E63 — TGLA-413): let properties and
 * businesses are listed, corrected and removed the same way. Texts under `tax:<texts>`.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus } from 'lucide-react';
import Button from '../../Button';
import { DeleteInPlace } from '../../ui/DeleteInPlace';
import { useReportFormat } from '../TaxReportView';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import type { KindedYearRecord } from '../../../services/tax/yearRecordService';
import { holderShare, mainPersonOf } from '../../../services/tax/household/household';
import { householdService } from '../../../services/tax/household/householdService';
import { Card } from './shared';

export interface YearRecordsProps {
    jurisdiction: JurisdictionId;
    taxYear: string;
    onChange: () => void;
    /** Whose records the return shown covers, when the year has several; the user's return otherwise */
    covers?: readonly string[] | null;
}

type HeldRecord = KindedYearRecord & { holderId?: string };

export interface RecordFormProps<T> {
    jurisdiction: JurisdictionId;
    taxYear: string;
    initial: Partial<T>;
    /** Whose a new one is, unless the user says otherwise */
    owner: string;
    onSaved: () => Promise<void>;
    onCancel: () => void;
}

export function YearRecordsPanel<T extends HeldRecord>({ texts, service, amountOf, form, suggested, jurisdiction, taxYear, onChange, covers }: YearRecordsProps & {
    texts: 'rental' | 'business';
    service: { list(jurisdiction: JurisdictionId, taxYear: string): Promise<T[]>; remove(id: string): Promise<boolean> };
    /** The figure shown on its line */
    amountOf: (record: T) => number;
    form: (props: RecordFormProps<T>, records: readonly T[]) => React.ReactNode;
    /** Records the app can start with what it knows */
    suggested?: (records: readonly T[]) => ReadonlyArray<{ key: string; name: string; initial: Partial<T> }>;
}): React.ReactElement {
    const { t } = useTranslation();
    const { money } = useReportFormat(getJurisdiction(jurisdiction).currency);
    const [records, setRecords] = useState<T[] | null>(null);
    const [editing, setEditing] = useState<Partial<T> | null>(null);

    useEffect(() => {
        let cancelled = false;
        setEditing(null);
        void service.list(jurisdiction, taxYear).then(list => { if (!cancelled) setRecords(list); });
        return () => { cancelled = true; };
    }, [service, jurisdiction, taxYear]);

    const reload = async (): Promise<void> => {
        setRecords(await service.list(jurisdiction, taxYear));
        setEditing(null);
        onChange();
    };
    const year = householdService.yearOf(jurisdiction, taxYear);
    const members = covers ?? (year ? getJurisdiction(jurisdiction).household.returnMembers(year) : null);
    const kindOf = ({ kind, holderId }: T): string => {
        const share = members ? holderShare(holderId, members) : 1;
        return [t(`tax:${texts}.kinds.${kind}`), share === 1 ? null : t(`tax:${texts}.share.${share === 0 ? 'none' : 'half'}`)].filter(Boolean).join(' · ');
    };

    return (
        <Card id={`prepare-${texts}`} title={t(`tax:${texts}.title`)} intro={t(`tax:${texts}.intro.${jurisdiction}`)}>
            {records && records.length > 0 && (
                <ul className="divide-y divide-subtle">
                    {records.map(record => (
                        <li key={record.id} className="flex flex-wrap items-center gap-3 py-2">
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-primary">{record.name}</p>
                                <p className="text-xs text-secondary">{kindOf(record)}</p>
                            </div>
                            <span className="text-sm font-semibold tabular-nums text-primary">{money(amountOf(record))}</span>
                            <Button size="sm" variant="ghost" aria-label={t(`tax:${texts}.edit`, { name: record.name })} onClick={() => setEditing(record)}><Pencil size={14} aria-hidden="true" /></Button>
                            <DeleteInPlace label={t(`tax:${texts}.delete`, { name: record.name })} warning={t(`tax:${texts}.deleteWarning`)} confirmLabel={t('common:buttons.delete')}
                                onDelete={async () => { await service.remove(record.id); await reload(); }} />
                        </li>
                    ))}
                </ul>
            )}
            {editing
                ? form({ jurisdiction, taxYear, initial: editing, owner: mainPersonOf(covers), onSaved: reload, onCancel: () => setEditing(null) }, records ?? [])
                : records && (
                    <div className="flex flex-wrap gap-2">
                        {suggested?.(records).map(({ key, name, initial }) => <Button key={key} size="sm" onClick={() => setEditing(initial)}><Plus size={14} aria-hidden="true" />{t(`tax:${texts}.complete`, { name })}</Button>)}
                        <Button size="sm" variant="secondary" onClick={() => setEditing({})}><Plus size={14} aria-hidden="true" />{t(`tax:${texts}.add`)}</Button>
                    </div>
                )}
        </Card>
    );
}
