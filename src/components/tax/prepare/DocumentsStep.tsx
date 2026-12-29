/**
 * Documents of the year (Epic E58 — TGLA-384): those that concern the user, read on the device or copied by hand. A
 * payslip goes to the income form, a letting statement or an interest certificate to the property it is about.
 */
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle, Circle, FileText } from 'lucide-react';
import Button from '../../Button';
import { DeleteInPlace } from '../../ui/DeleteInPlace';
import { EarnedIncomePanel } from '../EarnedIncomePanel';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import { readTaxDocumentFile, type TaxDocumentKind, type TaxDocumentReading } from '../../../services/tax/documents/taxDocument';
import { taxDocumentService, type TaxDocument } from '../../../services/tax/documents/taxDocumentService';
import type { ExpectedDocument } from '../../../services/tax/declaration/declaration';
import { fromDocument } from '../../../services/tax/rental/rentalYear';
import { rentalYearService } from '../../../services/tax/rental/rentalYearService';
import { DocumentForm } from './DocumentForm';
import { RentalForm, type RentalReading } from './RentalForm';
import { mainPersonOf } from '../../../services/tax/household/household';
import { Card, SelectField, type StepProps } from './shared';

const INCOME_KINDS: ReadonlySet<TaxDocumentKind> = new Set<TaxDocumentKind>(['fr_payslip', 'uk_p60', 'uk_p45']);
const RENTAL_KINDS: ReadonlySet<TaxDocumentKind> = new Set<TaxDocumentKind>(['fr_rental_statement', 'fr_scpi_statement', 'fr_loan_interest', 'uk_rental_statement', 'uk_mortgage_interest']);

type Mode =
    | { step: 'idle' }
    | { step: 'reading' }
    | { step: 'choose'; notice: string }
    | { step: 'boxes'; key: string; kind: TaxDocumentKind; taxYear: string; reading?: TaxDocumentReading; fileName?: string; instituteId?: string }
    | { step: 'income'; key: string; file?: File }
    | { step: 'rental'; key: string; read?: RentalReading; name?: string };

export const DocumentsStep: React.FC<StepProps & { years: readonly string[] }> = ({ prepared, years, onChange }) => {
    const { t } = useTranslation();
    const { declaration, properties, institutions } = prepared;
    const { jurisdiction, taxYear } = declaration;
    const kinds = getJurisdiction(jurisdiction).declaration.documents.map(({ kind }) => kind);
    const input = useRef<HTMLInputElement>(null);
    const [mode, setMode] = useState<Mode>({ step: 'idle' });
    const [saved, setSaved] = useState<string | null>(null);

    const yearFor = (kind: TaxDocumentKind): string => declaration.documents.find(document => document.kind === kind)?.taxYear ?? taxYear;
    const keyOf = (): string => crypto.randomUUID();

    const open = (kind: TaxDocumentKind, expected?: ExpectedDocument): void => {
        setSaved(null);
        if (INCOME_KINDS.has(kind)) setMode({ step: 'income', key: keyOf() });
        else if (RENTAL_KINDS.has(kind)) setMode({ step: 'rental', key: keyOf(), ...(expected?.name ? { name: expected.name } : {}) });
        else setMode({ step: 'boxes', key: keyOf(), kind, taxYear: yearFor(kind), ...(expected?.instituteId ? { instituteId: expected.instituteId } : {}) });
    };

    const pick = async (file: File): Promise<void> => {
        setSaved(null);
        setMode({ step: 'reading' });
        const result = await readTaxDocumentFile(new Uint8Array(await file.arrayBuffer()), jurisdiction);
        if (result.status !== 'read' || result.reading.kind === 'unknown') {
            setMode({ step: 'choose', notice: result.status === 'read' ? 'unknown' : result.status });
            return;
        }
        const { reading } = result;
        if (INCOME_KINDS.has(reading.kind)) setMode({ step: 'income', key: keyOf(), file });
        else if (RENTAL_KINDS.has(reading.kind)) setMode({ step: 'rental', key: keyOf(), read: { amounts: fromDocument(reading.amounts), fileName: file.name } });
        else {
            const known = reading.taxYear && getJurisdiction(jurisdiction).taxYear.window(reading.taxYear) ? reading.taxYear : yearFor(reading.kind);
            setMode({ step: 'boxes', key: keyOf(), kind: reading.kind, taxYear: known, reading, fileName: file.name });
        }
    };

    const done = (year: string): void => {
        setMode({ step: 'idle' });
        setSaved(year === taxYear ? t('tax:documents.saved') : t('tax:documents.savedOtherYear', { year }));
        onChange();
    };
    const recordOf = (expected: ExpectedDocument): TaxDocument | undefined => (expected.received
        ? taxDocumentService.ofYear(jurisdiction, expected.taxYear ?? taxYear).find(document => document.kind === expected.kind && (!expected.instituteId || document.instituteId === expected.instituteId) && (expected.kind !== 'fr_ifu' || Boolean(expected.instituteId) || document.issuer === expected.name))
        : undefined);

    return (
        <Card id="prepare-documents" title={t('tax:documents.title')} intro={t('tax:documents.intro')}>
            <div className="flex flex-wrap items-center gap-3">
                <input ref={input} type="file" accept="application/pdf" className="hidden" data-testid="tax-document-file" aria-label={t('tax:documents.import')}
                    onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void pick(file); }} />
                <Button size="sm" isLoading={mode.step === 'reading'} disabled={mode.step === 'reading'} onClick={() => input.current?.click()}><FileText size={14} aria-hidden="true" />{t('tax:documents.import')}</Button>
                <p role="status" className="text-xs text-secondary">{mode.step === 'reading' ? t('tax:documents.reading') : saved}</p>
            </div>

            {mode.step === 'choose' && (
                <div className="space-y-3 rounded-xl border border-warning/30 bg-warning/5 p-4">
                    <p role="status" className="text-xs text-secondary">{t(`tax:documents.${mode.notice}`)}</p>
                    <SelectField label={t('tax:documents.kind')} value="" onChange={kind => { if (kind) open(kind as TaxDocumentKind); }}
                        options={[{ value: '', label: t('tax:documents.chooseKind') }, ...kinds.map(kind => ({ value: kind, label: t(`tax:documents.kinds.${kind}`) }))]} />
                </div>
            )}
            {mode.step === 'boxes' && (
                <DocumentForm key={mode.key} jurisdiction={jurisdiction} kind={mode.kind} taxYear={mode.taxYear} reading={mode.reading} fileName={mode.fileName} institutions={institutions} instituteId={mode.instituteId}
                    onSaved={done} onCancel={() => setMode({ step: 'idle' })} />
            )}
            {mode.step === 'income' && <EarnedIncomePanel key={mode.key} jurisdiction={jurisdiction} taxYear={taxYear} years={years} onChange={onChange} file={mode.file} covers={prepared.scope.members} />}
            {mode.step === 'rental' && (
                <RentalForm key={mode.key} jurisdiction={jurisdiction} taxYear={taxYear} properties={properties} rentals={rentalYearService.ofYear(jurisdiction, taxYear)} owner={mainPersonOf(prepared.scope.members)} read={mode.read}
                    initial={mode.read ? undefined : rentalYearService.ofYear(jurisdiction, taxYear).find(({ name }) => name === mode.name) ?? { name: mode.name, instrumentId: properties.find(({ name }) => name === mode.name)?.id }}
                    onSaved={() => done(taxYear)} onCancel={() => setMode({ step: 'idle' })} />
            )}

            <ul className="divide-y divide-subtle">
                {declaration.documents.map(document => {
                    const record = recordOf(document);
                    const title = t(`tax:documents.kinds.${document.kind}`);
                    return (
                        <li key={`${document.kind}-${document.instituteId ?? document.name ?? ''}`} className="flex flex-wrap items-start gap-3 py-3">
                            {document.received
                                ? <CheckCircle size={16} className="mt-0.5 shrink-0 text-positive" aria-label={t('tax:documents.received')} />
                                : <Circle size={16} className="mt-0.5 shrink-0 text-tertiary" aria-label={t('tax:documents.missing')} />}
                            <div className="min-w-0 flex-1 basis-56">
                                <p className="text-sm font-medium text-primary">{document.name ? `${title} · ${document.name}` : title}</p>
                                <p className="text-xs text-secondary">{record?.fileName ?? t(`tax:documents.where.${document.kind}`)}</p>
                            </div>
                            <Button size="sm" variant="secondary" onClick={() => open(document.kind, document)}>{t('tax:documents.copy')}</Button>
                            {record && (
                                <DeleteInPlace label={t('tax:documents.delete', { name: title })} warning={t('tax:documents.deleteWarning')} confirmLabel={t('common:buttons.delete')}
                                    onDelete={async () => { await taxDocumentService.remove(record.id); onChange(); }} />
                            )}
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
};
