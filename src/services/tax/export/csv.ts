/**
 * The tax report as a spreadsheet (Epic E55 — TGLA-362): every line, then every box of the forms, in the user's language.
 * Amounts stay plain numbers, so that a spreadsheet can add them up; the JSON export keeps the raw report.
 */
import { csvRow } from '../../files/csv';
import { boxText, type FormBox, type TaxReport } from '../engine/report';

type Translate = (key: string, params?: Record<string, unknown>) => string;

export function taxReportCsv(report: TaxReport, t: Translate): string {
    const lines = report.sections.flatMap(section => section.lines.map(line => [
        t(`tax:report.sections.${section.id}.title`), line.date, line.symbol, line.name, t(`tax:report.csv.kinds.${line.kind}`), line.quantity,
        line.proceeds, line.cost, line.fees, line.result, line.tax,
        t(`tax:declaration.confidence.${line.confidence}`), line.missing.map(key => t(`tax:report.missing.${key}`)).join(' ; '),
    ]));
    const boxes = report.forms.flatMap(form => {
        const cells = (box: FormBox, row = ''): unknown[] => [t(`tax:report.forms.${form.formId}`), row, box.boxId, t(box.labelKey), box.kind === 'text' ? boxText(box, t) : box.amount];
        return [
            ...form.boxes.map(box => cells(box)),
            ...(form.rows ?? []).flatMap((row, index) => row.boxes.map(box => cells(box, row.title ?? t('tax:report.formRow', { index: index + 1 })))),
        ];
    });
    const heads = (keys: readonly string[]): string[] => keys.map(key => t(`tax:report.${key}`));
    return [
        heads([
            'csv.part', 'csv.date', 'csv.symbol', 'csv.name', 'csv.kind', 'csv.quantity',
            'columns.proceeds', 'columns.cost', 'columns.fees', 'csv.result', 'columns.tax', 'csv.confidence', 'csv.missing',
        ]),
        ...lines,
        [],
        heads(['csv.form', 'csv.line', 'columns.box', 'columns.label', 'columns.value']),
        ...boxes,
    ].map(csvRow).join('\n');
}
