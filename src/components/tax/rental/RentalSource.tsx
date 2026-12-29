/**
 * What a letting simulator starts from (Epic E57 — TGLA-398): a home of the user, with the figures of its yearly sheet
 * or those the app already knows; a home without a sheet can then be recorded with the figures shown.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Save } from 'lucide-react';
import Button from '../../Button';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import { rentalStarts, type RentalSource } from '../../../services/tax/rental/rentalPrefill';
import type { RentalAmounts, RentalField, RentalKind } from '../../../services/tax/rental/rentalYear';
import { rentalYearService } from '../../../services/tax/rental/rentalYearService';
import { FIELD_CLASS } from './fields';

interface Props {
    jurisdiction: JurisdictionId;
    taxYear: string;
    /** Kinds of letting the simulator compares */
    kinds: readonly RentalKind[];
    /** Null: a home that is not in the app */
    onPick: (source: RentalSource | null) => void;
    /** The figures shown, as the yearly sheet names them */
    figures: { kind: RentalKind; amounts: RentalAmounts };
}

export const RentalSourceBar: React.FC<Props> = ({ jurisdiction, taxYear, kinds, onPick, figures }) => {
    const { t } = useTranslation();
    const [sources, setSources] = useState<RentalSource[]>([]);
    const [picked, setPicked] = useState('');
    const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
    const latest = useRef({ kinds, onPick });
    useEffect(() => { latest.current = { kinds, onPick }; });

    useEffect(() => {
        let cancelled = false;
        void rentalStarts(jurisdiction, taxYear).then(found => {
            if (cancelled) return;
            const known = found.filter(({ kind }) => latest.current.kinds.includes(kind));
            setSources(known);
            setPicked(known[0]?.key ?? '');
            setState('idle');
            if (known[0]) latest.current.onPick(known[0]);
        });
        return () => { cancelled = true; };
    }, [jurisdiction, taxYear]);

    const source = sources.find(({ key }) => key === picked);
    if (sources.length === 0) return null;

    const pick = (key: string): void => {
        setPicked(key);
        setState('idle');
        onPick(sources.find(item => item.key === key) ?? null);
    };
    const save = async (home: RentalSource): Promise<void> => {
        setState('saving');
        const fields = getJurisdiction(jurisdiction).rentalFields(figures.kind);
        const entries = (Object.entries(figures.amounts) as Array<[RentalField, number]>).filter(([field, amount]) => amount > 0 && fields.includes(field));
        const result = await rentalYearService.save({
            jurisdiction, taxYear, name: home.name, kind: figures.kind,
            ...(home.instrumentId ? { instrumentId: home.instrumentId } : {}),
            amounts: Object.fromEntries(entries),
            origins: Object.fromEntries(entries.map(([field, amount]) => [field, amount === home.amounts[field] ? home.origins[field] ?? 'manual' : 'manual'])),
            operationIds: home.operationIds,
        });
        if (result.success) setSources(list => list.map(item => (item.key === home.key ? { ...item, recorded: true } : item)));
        setState(result.success ? 'saved' : 'failed');
    };

    return (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-subtle bg-subtle/40 p-4">
            <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1 text-xs text-secondary">
                {t('tax:optimization.rental.startFrom')}
                <select value={picked} onChange={event => pick(event.target.value)} className={FIELD_CLASS}>
                    {sources.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}
                    <option value="">{t('tax:rental.newProperty')}</option>
                </select>
            </label>
            {source && !source.recorded && (
                <Button className="h-auto! min-h-8 py-1.5 whitespace-normal!" type="button" size="sm" variant="secondary" isLoading={state === 'saving'} disabled={state === 'saving'} onClick={() => { void save(source); }}>
                    <Save size={14} aria-hidden="true" />{t('tax:optimization.rental.saveSheet', { year: taxYear })}
                </Button>
            )}
            <p role="status" className="basis-full text-xs text-secondary empty:hidden">
                {state === 'saved' ? t('tax:optimization.rental.sheetSaved', { year: taxYear })
                    : state === 'failed' ? t('tax:optimization.rental.sheetFailed')
                        : source ? t(`tax:optimization.rental.${source.recorded ? 'fromSheet' : 'fromApp'}`, { year: taxYear }) : null}
            </p>
        </div>
    );
};
