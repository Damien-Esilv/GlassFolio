/** Let properties of the year, one line each (Epic E58 — TGLA-384). */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus } from 'lucide-react';
import Button from '../../Button';
import { DeleteInPlace } from '../../ui/DeleteInPlace';
import { useReportFormat } from '../TaxReportView';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import type { RentalKind, RentalYear } from '../../../services/tax/rental/rentalYear';
import { rentalYearService } from '../../../services/tax/rental/rentalYearService';
import { holderShare, mainPersonOf } from '../../../services/tax/household/household';
import { householdService } from '../../../services/tax/household/householdService';
import { RentalForm } from './RentalForm';
import { Card } from './shared';

export const RentalPanel: React.FC<{
    jurisdiction: JurisdictionId;
    taxYear: string;
    properties: ReadonlyArray<{ id: string; name: string; kind?: RentalKind }>;
    onChange: () => void;
    /** Whose rents the return shown covers, when the year has several; the user's return otherwise */
    covers?: readonly string[] | null;
}> = ({ jurisdiction, taxYear, properties, onChange, covers }) => {
    const { t } = useTranslation();
    const { money } = useReportFormat(getJurisdiction(jurisdiction).currency);
    const [rentals, setRentals] = useState<RentalYear[] | null>(null);
    const [editing, setEditing] = useState<Partial<RentalYear> | null>(null);

    useEffect(() => {
        let cancelled = false;
        setEditing(null);
        void rentalYearService.list(jurisdiction, taxYear).then(list => { if (!cancelled) setRentals(list); });
        return () => { cancelled = true; };
    }, [jurisdiction, taxYear]);

    const reload = async (): Promise<void> => {
        setRentals(await rentalYearService.list(jurisdiction, taxYear));
        setEditing(null);
        onChange();
    };
    const year = householdService.yearOf(jurisdiction, taxYear);
    const members = covers ?? (year ? getJurisdiction(jurisdiction).household.returnMembers(year) : null);
    const shareOf = (rental: RentalYear): number => (members ? holderShare(rental.holderId, members) : 1);
    const missing = properties.filter(({ id }) => !rentals?.some(({ instrumentId }) => instrumentId === id));

    return (
        <Card id="prepare-rentals" title={t('tax:rental.title')} intro={t(`tax:rental.intro.${jurisdiction}`)}>
            {(rentals ?? []).length > 0 && (
                <ul className="divide-y divide-subtle">
                    {(rentals ?? []).map(rental => (
                        <li key={rental.id} className="flex flex-wrap items-center gap-3 py-2">
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-primary">{rental.name}</p>
                                <p className="text-xs text-secondary">
                                    {[t(`tax:rental.kinds.${rental.kind}`), shareOf(rental) === 1 ? null : t(`tax:rental.share.${shareOf(rental) === 0 ? 'none' : 'half'}`)].filter(Boolean).join(' · ')}
                                </p>
                            </div>
                            <span className="text-sm font-semibold tabular-nums text-primary">{money(rental.amounts.rents ?? 0)}</span>
                            <Button size="sm" variant="ghost" aria-label={t('tax:rental.edit', { name: rental.name })} onClick={() => setEditing(rental)}><Pencil size={14} aria-hidden="true" /></Button>
                            <DeleteInPlace label={t('tax:rental.delete', { name: rental.name })} warning={t('tax:rental.deleteWarning')} confirmLabel={t('common:buttons.delete')}
                                onDelete={async () => { await rentalYearService.remove(rental.id); await reload(); }} />
                        </li>
                    ))}
                </ul>
            )}
            {editing
                ? <RentalForm key={editing.id ?? editing.instrumentId ?? 'new'} jurisdiction={jurisdiction} taxYear={taxYear} properties={properties} rentals={rentals ?? []} initial={editing} owner={mainPersonOf(covers)} onSaved={reload} onCancel={() => setEditing(null)} />
                : rentals && (
                    <div className="flex flex-wrap gap-2">
                        {missing.map(({ id, name, kind }) => <Button key={id} size="sm" onClick={() => setEditing({ instrumentId: id, name, ...(kind ? { kind } : {}) })}><Plus size={14} aria-hidden="true" />{t('tax:rental.complete', { name })}</Button>)}
                        <Button size="sm" variant="secondary" onClick={() => setEditing({})}><Plus size={14} aria-hidden="true" />{t('tax:rental.add')}</Button>
                    </div>
                )}
        </Card>
    );
};
