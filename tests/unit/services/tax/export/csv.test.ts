/** The tax report as a spreadsheet (TGLA-362): the user's words, and amounts a spreadsheet can add up. */
import { describe, expect, it } from 'vitest';
import '../../../../../src/services/tax/taxI18n';
import i18n from 'i18next';
import { taxReportCsv } from '../../../../../src/services/tax/export/csv';
import type { TaxLine, TaxReport } from '../../../../../src/services/tax/engine/report';

const line = (fields: Partial<TaxLine>): TaxLine => ({
    id: 'l', transactionIds: ['t'], date: '2025-06-01', symbol: 'ETH', name: 'Ethereum', kind: 'disposal', proceeds: 1600, cost: 1000, fees: 2.5, result: 597.5, confidence: 'determined', steps: [], missing: [], ...fields,
});
/** The page's own way of asking for a text */
const textsIn = (language: string) => (key: string, params?: Record<string, unknown>): string => i18n.t(key, { ...params, lng: language });
const report = {
    sections: [
        { id: 'crypto', figures: [], notes: [], lines: [line({ quantity: 0.005 }), line({ symbol: '=EVIL', name: '=HYPERLINK("x")', result: -10, confidence: 'estimated', missing: ['acquisition_cost_assumed', 'crypto_history_incomplete'] })] },
        { id: 'income', figures: [], notes: [], lines: [line({ kind: 'income', cost: 0, fees: 0, tax: 3 })] },
    ],
    forms: [{ formId: '2086', boxes: [{ boxId: '224', labelKey: 'tax:report.boxes.2086.cession_result', amount: 597.5, confidence: 'determined', steps: [] }], rows: [
        { key: 'a', boxes: [{ boxId: '211', labelKey: 'tax:report.boxes.2086.cession_date', amount: 0, kind: 'text', text: '2025-06-01', confidence: 'determined', steps: [] }] },
    ] }, { formId: '3916', boxes: [], rows: [
        { key: 'b', title: 'IBKR · CTO', boxes: [{ boxId: '3.1', labelKey: 'tax:report.boxes.3916.number', amount: 0, kind: 'text', textKey: 'tax:report.foreign.numberEnding', textParams: { ending: '1234' }, confidence: 'determined', steps: [] }] },
    ] }],
} as unknown as TaxReport;

describe('taxReportCsv', () => {
    it('lists every line in the language of the user, with plain numbers', () => {
        const [head, first, second, income] = taxReportCsv(report, textsIn('fr')).split('\n');
        expect(head).toBe("Partie,Date,Symbole,Nom,Nature,Quantité,Prix de cession,Prix de revient,Frais,Résultat,Impôt,Fiabilité,À compléter");
        expect(first).toBe('Actifs numériques,2025-06-01,ETH,Ethereum,Cession,0.005,1600,1000,2.5,597.5,,Déterminé,');
        // A name read in a file or on a blockchain is never a formula
        expect(second).toContain(`'=EVIL,"'=HYPERLINK(""x"")",Cession,,1600,1000,2.5,-10,,`);
        expect(second).toContain("prix d'achat estimé au cours du jour ; historique crypto incomplet");
        expect(income).toContain(',Revenu,,1600,0,0,597.5,3,');
    });

    it('then every box of the forms, line by line', () => {
        const rows = taxReportCsv(report, textsIn('en')).split('\n');
        const start = rows.findIndex(row => row.startsWith('Form,'));
        expect(rows[start - 1]).toBe('');
        expect(rows[start]).toBe('Form,Line,Box,What it is,Value');
        expect(rows.slice(start + 1).map(row => row.split(',').slice(1, 3))).toEqual([['', '224'], ['Line 1', '211'], ['IBKR · CTO', '3.1']]);
        expect(rows[start + 1]).toMatch(/597\.5$/);
        expect(rows[start + 2]).toMatch(/2025-06-01$/);
        // A repeated block with a name goes by it, and a value the form words is worded
        expect(rows.at(-1)).toBe("Form 3916 / 3916-bis — accounts abroad,IBKR · CTO,3.1,Account number,Ends with 1234: copy it in full from a statement or your online profile");
        // No key is left in place of a text
        expect(rows.join('\n')).not.toMatch(/tax:|report\./);
    });
});
