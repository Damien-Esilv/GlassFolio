/**
 * HMRC's calculations (TGLA-401): the SA302 of someone who files a return, the P800 of someone taxed through their
 * employer. A return can be amended for twelve months after its deadline, then only claimed back within four years of the
 * tax year; the figures of a P800 are settled with HMRC.
 */
import { taxYearWindow } from '../../core/taxYear';
import type { NoticeSpec } from '../../notice/notice';

const AMEND_URL = 'https://www.gov.uk/self-assessment-tax-returns/corrections';
const P800_URL = 'https://www.gov.uk/tax-overpayments-and-underpayments';
const RELIEF_YEARS = 4;

export const ukNotice: NoticeSpec = {
    kinds: [
        { kind: 'uk_sa302', figures: ['taxableIncome', 'incomeTax', 'capitalGainsTax', 'withheld'] },
        { kind: 'uk_p800', figures: ['taxableIncome', 'incomeTax', 'withheld'] },
    ],

    figuresOf({ tax }) {
        const lineOf = (key: string): number => tax.lines.find(line => line.key === key)?.amount ?? 0;
        const gains = lineOf('ukCapitalGains');
        return {
            taxableIncome: lineOf('ukTaxable'),
            incomeTax: Math.round((tax.total - gains) * 100) / 100,
            capitalGainsTax: gains,
            withheld: tax.alreadyPaid.reduce((sum, { amount }) => sum + amount, 0),
        };
    },

    remedies(kind, taxYear, today) {
        if (kind === 'uk_p800') return [{ key: 'ukContact', url: P800_URL }];
        const end = taxYearWindow('UK', taxYear)?.end;
        if (!end) return [];
        const endYear = Number(end.slice(0, 4));
        // The return is due on 31 January after the tax year; it can be amended until the next one
        const amendEnd = `${endYear + 2}-01-31`;
        if (today <= amendEnd) return [{ key: 'ukAmend', until: amendEnd, url: AMEND_URL }];
        const reliefEnd = `${endYear + RELIEF_YEARS}${end.slice(4)}`;
        return today <= reliefEnd ? [{ key: 'ukRelief', until: reliefEnd, url: AMEND_URL }] : [{ key: 'tooLate', url: AMEND_URL }];
    },
};
