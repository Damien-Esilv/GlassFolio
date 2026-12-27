/**
 * Figures of a tax document to check or to copy (Epic E58 — TGLA-384): the boxes its kind can carry, and what a tax
 * notice says for the next year. The same form serves a document read on the device and one copied by hand.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '../../Button';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import type { TaxDocumentFacts, TaxDocumentKind, TaxDocumentReading } from '../../../services/tax/documents/taxDocument';
import { taxDocumentService } from '../../../services/tax/documents/taxDocumentService';
import type { NoticeFigure } from '../../../services/tax/notice/notice';
import { listRegistryBoxes } from '../../../services/tax/registry/loadRegistry';
import { readAmount, SelectField, TextField } from './shared';

/** Documents that say what is left of earlier years, for the next one */
const CARRYING_KINDS: ReadonlySet<TaxDocumentKind> = new Set<TaxDocumentKind>(['fr_assessment', 'fr_return']);
const CARRIED = ['propertyDeficits', 'retirementCap', 'retirementCapPartner'] as const;
/** What last year's own return says of the household */
const RETURN_FIGURES: readonly NoticeFigure[] = ['shares', 'referenceIncome'];
const STATEMENT_KIND: TaxDocumentKind = 'fr_ifu';
const LOSS_YEARS = 10;
const OTHER = '';

const asText = (value: number | undefined): string => (value === undefined ? '' : String(value));

export const DocumentForm: React.FC<{
    jurisdiction: JurisdictionId;
    kind: TaxDocumentKind;
    taxYear: string;
    reading?: TaxDocumentReading;
    fileName?: string;
    institutions: ReadonlyArray<{ id: string; name: string }>;
    instituteId?: string;
    onSaved: (taxYear: string) => void | Promise<void>;
    onCancel: () => void;
}> = ({ jurisdiction, kind, taxYear, reading, fileName, institutions, instituteId, onSaved, onCancel }) => {
    const { t } = useTranslation();
    const carrying = CARRYING_KINDS.has(kind);
    const figures = getJurisdiction(jurisdiction).declaration.notice.kinds.find(item => item.kind === kind)?.figures ?? (carrying ? RETURN_FIGURES : []);
    // A tax notice states a result: it carries no box to fill
    const notice = figures.length > 0;
    const statement = kind === STATEMENT_KIND;
    const boxes = listRegistryBoxes(jurisdiction, taxYear);
    const offered = getJurisdiction(jurisdiction).declaration.documents.find(item => item.kind === kind)?.concepts ?? [];
    // A box read on the document is always shown, even one the app would not have asked for
    const concepts = notice ? [] : [...offered, ...Object.keys(reading?.amounts ?? {}).filter(concept => !offered.includes(concept))].filter(concept => boxes.some(box => box.concept === concept));
    const issuer = (reading?.issuer ?? '').trim().toLowerCase();
    const guessed = institutions.find(({ name }) => issuer !== '' && (issuer.includes(name.toLowerCase()) || name.toLowerCase().includes(issuer)))?.id;
    const lossYears = Array.from({ length: LOSS_YEARS }, (_, index) => String(Number(taxYear) - index));

    const [institute, setInstitute] = useState(instituteId ?? guessed ?? OTHER);
    const [name, setName] = useState(reading?.issuer ?? '');
    const [texts, setTexts] = useState<Record<string, string>>(() => ({
        ...Object.fromEntries(Object.entries(reading?.amounts ?? {}).map(([concept, amount]) => [concept, String(amount)])),
        ...Object.fromEntries(figures.map(figure => [figure, asText(reading?.facts?.[figure])])),
        propertyDeficits: asText(reading?.facts?.propertyDeficits),
        retirementCap: asText(reading?.facts?.retirementCaps?.[0]),
        retirementCapPartner: asText(reading?.facts?.retirementCaps?.[1]),
        ...Object.fromEntries(Object.entries(reading?.facts?.securitiesLosses ?? {}).map(([year, amount]) => [`loss:${year}`, String(amount)])),
    }));
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const setText = (key: string, value: string): void => setTexts(current => ({ ...current, [key]: value }));

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const read = Object.fromEntries(Object.entries(texts).map(([key, value]) => [key, readAmount(value)]));
        if (Object.values(read).some(value => value === null)) {
            setError('invalid_amount');
            return;
        }
        const of = (key: string): number | undefined => read[key] ?? undefined;
        const losses = Object.fromEntries(lossYears.flatMap(year => { const amount = of(`loss:${year}`); return amount ? [[year, amount]] : []; }));
        const caps = of('retirementCap') !== undefined ? [of('retirementCap') ?? 0, ...(of('retirementCapPartner') !== undefined ? [of('retirementCapPartner') ?? 0] : [])] : undefined;
        const facts: TaxDocumentFacts = {
            ...Object.fromEntries(figures.flatMap(figure => { const amount = of(figure); return amount === undefined ? [] : [[figure, amount]]; })),
            ...(Object.keys(losses).length > 0 ? { securitiesLosses: losses } : {}),
            ...(of('propertyDeficits') !== undefined ? { propertyDeficits: of('propertyDeficits') } : {}),
            ...(caps ? { retirementCaps: caps } : {}),
        };
        const amounts = notice ? reading?.amounts ?? {} : Object.fromEntries(concepts.flatMap(concept => { const amount = of(concept); return amount === undefined ? [] : [[concept, amount]]; }));
        setSaving(true);
        setError(null);
        const result = await taxDocumentService.save({
            jurisdiction, taxYear, kind, amounts,
            issuer: statement ? institutions.find(({ id }) => id === institute)?.name ?? name : reading?.issuer ?? '',
            ...(statement && institute ? { instituteId: institute } : {}),
            ...(fileName ? { fileName } : {}),
            ...(notice ? { facts } : {}),
        });
        if (!result.success) {
            setSaving(false);
            setError(result.error);
            return;
        }
        await onSaved(taxYear);
        setSaving(false);
    };

    return (
        <form onSubmit={event => { void submit(event); }} noValidate className="space-y-4 rounded-xl border border-subtle p-4">
            <div>
                <p className="text-sm font-semibold text-primary">{t(`tax:documents.kinds.${kind}`)}</p>
                <p className="mt-1 text-xs text-secondary">{fileName ? t('tax:documents.check', { file: fileName }) : t('tax:documents.copyHint')}</p>
            </div>
            {statement && (
                <div className="grid gap-3 sm:grid-cols-2">
                    <SelectField label={t('tax:documents.institution')} value={institute} onChange={setInstitute} hint={t('tax:documents.institutionHint')}
                        options={[...institutions.map(({ id, name: label }) => ({ value: id, label })), { value: OTHER, label: t('tax:documents.otherInstitution') }]} />
                    {institute === OTHER && <TextField label={t('tax:documents.issuer')} value={name} onChange={setName} />}
                </div>
            )}
            {concepts.length > 0 && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {concepts.map(concept => {
                        const box = boxes.find(item => item.concept === concept);
                        return box && <TextField key={concept} type="amount" label={`${box.boxId} · ${t(`tax:report.boxes.${box.formId}.${box.boxId}`)}`} value={texts[concept] ?? ''} onChange={value => setText(concept, value)} />;
                    })}
                </div>
            )}
            {notice && (
                <>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {figures.map(figure => <TextField key={figure} type="amount" label={t(`tax:notice.figures.${figure}`)} value={texts[figure] ?? ''} onChange={value => setText(figure, value)} />)}
                        {carrying && CARRIED.map(key => <TextField key={key} type="amount" label={t(`tax:documents.facts.${key}`)} value={texts[key] ?? ''} onChange={value => setText(key, value)} />)}
                    </div>
                    {carrying && <fieldset className="space-y-2">
                        <legend className="text-xs font-semibold text-primary">{t('tax:documents.facts.losses')}</legend>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                            {lossYears.map(year => <TextField key={year} type="amount" label={year} value={texts[`loss:${year}`] ?? ''} onChange={value => setText(`loss:${year}`, value)} />)}
                        </div>
                    </fieldset>}
                </>
            )}
            {error && <p role="alert" className="text-xs text-negative">{t(`tax:documents.errors.${error}`)}</p>}
            <div className="flex gap-2">
                <Button type="submit" size="sm" isLoading={saving} disabled={saving}>{t('tax:documents.save')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('common:buttons.cancel')}</Button>
            </div>
        </form>
    );
};
