/**
 * The French avis d'impôt (TGLA-401), received the summer after the income year. A mistake is corrected online while the
 * service is open, then by a claim until 31 December of the second year after the notice.
 */
import type { NoticeSpec } from '../../notice/notice';
import { computeFrenchTaxCalendar } from './calendar';

const CORRECT_URL = 'https://www.service-public.gouv.fr/particuliers/vosdroits/F33885';
const CLAIM_URL = 'https://www.service-public.gouv.fr/particuliers/vosdroits/F110';
const CLAIM_YEARS = 2;

export const frNotice: NoticeSpec = {
    kinds: [{ kind: 'fr_assessment', figures: ['shares', 'taxableIncome', 'referenceIncome', 'incomeTax', 'socialContributions', 'withheld'] }],

    figuresOf({ shares, tax }) {
        const lineOf = (key: string): number => tax.lines.find(line => line.key === key)?.amount ?? 0;
        return {
            ...(shares !== null ? { shares } : {}),
            taxableIncome: lineOf('taxableIncome'),
            ...(tax.referenceIncome !== undefined ? { referenceIncome: tax.referenceIncome } : {}),
            incomeTax: lineOf('incomeTax'),
            socialContributions: lineOf('socialContributions'),
            withheld: tax.alreadyPaid.filter(({ key }) => key === 'withheld' || key === 'instalments').reduce((sum, { amount }) => sum + amount, 0),
        };
    },

    remedies(_kind, taxYear, today) {
        const { correctionEnd } = computeFrenchTaxCalendar(taxYear);
        if (today <= correctionEnd) return [{ key: 'frCorrect', until: correctionEnd, url: CORRECT_URL }];
        const claimEnd = `${Number(taxYear) + 1 + CLAIM_YEARS}-12-31`;
        return today <= claimEnd ? [{ key: 'frClaim', until: claimEnd, url: CLAIM_URL }] : [{ key: 'tooLate', url: CLAIM_URL }];
    },
};
