/**
 * Demo earned income (Epic E55 — TGLA-374): the demo account shows the three sources at once. The last two complete
 * French years come from payslips (one employer, plus a three-month contract the year before last), the year in
 * course is estimated from the demo cash flow; the British years come from P60 certificates. The partner of the demo
 * household (TGLA-386) has a salary typed by hand. Years are relative to
 * now, so the demo reads the same whenever it is opened.
 */
import type { EarnedIncomeLine } from './tax/income/earnedIncomeService';

export const ukTaxYearLabel = (startYear: number): string => `${startYear}-${String(startYear + 1).slice(2)}`;
/** The UK tax year in course starts on 6 April */
export const ukStartYear = (now: Date): number => now.getUTCFullYear() - (now.toISOString().slice(5, 10) >= '04-06' ? 0 : 1);

export function buildDemoEarnedIncome(now: Date = new Date()): EarnedIncomeLine[] {
    const year = now.getUTCFullYear();
    const stamp = now.toISOString();
    const ukStart = ukStartYear(now);
    const line = (id: string, fields: Omit<EarnedIncomeLine, 'id' | 'createdAt' | 'updatedAt'>): EarnedIncomeLine => ({ id: `demo-earned-${id}`, ...fields, createdAt: stamp, updatedAt: stamp });
    return [
        line('fr-2', { jurisdiction: 'FR', taxYear: String(year - 2), kind: 'salary', label: 'ACME SAS', amount: 44280, source: 'payslip', taxWithheld: 3100, periodStart: `${year - 2}-01-01`, periodEnd: `${year - 2}-12-31`, fileName: `bulletin-acme-${year - 2}-12.pdf` }),
        line('fr-1', { jurisdiction: 'FR', taxYear: String(year - 1), kind: 'salary', label: 'ACME SAS', amount: 45960, source: 'payslip', taxWithheld: 3218, periodStart: `${year - 1}-01-01`, periodEnd: `${year - 1}-12-31`, fileName: `bulletin-acme-${year - 1}-12.pdf` }),
        line('fr-1-contract', { jurisdiction: 'FR', taxYear: String(year - 1), kind: 'salary', label: 'Studio Vernet', amount: 6400, source: 'payslip', taxWithheld: 448, periodStart: `${year - 1}-09-01`, periodEnd: `${year - 1}-11-30`, fileName: `bulletin-vernet-${year - 1}-11.pdf` }),
        line('fr-2-partner', { jurisdiction: 'FR', taxYear: String(year - 2), kind: 'salary', label: 'Mairie Exemple', amount: 24600, source: 'manual', taxWithheld: 740, memberId: 'partner' }),
        line('fr-1-partner', { jurisdiction: 'FR', taxYear: String(year - 1), kind: 'salary', label: 'Mairie Exemple', amount: 25100, source: 'manual', taxWithheld: 755, memberId: 'partner' }),
        line('fr-0', { jurisdiction: 'FR', taxYear: String(year), kind: 'salary', label: 'ACME SAS', amount: 40500, source: 'cashflow' }),
        line('uk-2', { jurisdiction: 'UK', taxYear: ukTaxYearLabel(ukStart - 2), kind: 'salary', label: 'ACME UK Ltd', amount: 46000, source: 'payslip', taxWithheld: 6686, periodStart: `${ukStart - 2}-04-06`, periodEnd: `${ukStart - 1}-04-05`, fileName: `p60-${ukStart - 1}.pdf` }),
        line('uk-1', { jurisdiction: 'UK', taxYear: ukTaxYearLabel(ukStart - 1), kind: 'salary', label: 'ACME UK Ltd', amount: 48500, source: 'payslip', taxWithheld: 7186, periodStart: `${ukStart - 1}-04-06`, periodEnd: `${ukStart}-04-05`, fileName: `p60-${ukStart}.pdf` }),
    ];
}
