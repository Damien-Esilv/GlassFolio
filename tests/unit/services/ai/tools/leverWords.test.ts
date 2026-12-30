/** A lever told by the assistant says what its card says, no more (TGLA-402, TGLA-435). */
import { describe, expect, it } from 'vitest';
import { leverWords } from '../../../../../src/services/ai/tools/leverWords';
import type { ReportText } from '../../../../../src/services/tax/export/reportText';
import type { TaxLever } from '../../../../../src/services/tax/engine/levers';

const forYou = (lever: Partial<TaxLever>): unknown =>
    leverWords({ id: 'frEstatePlan', category: 'estate', status: 'info', ...lever }, key => key, { params: values => values ?? {} } as ReportText, () => true).forYou;

describe('leverWords', () => {
    it('gives the figures of a lever only when something was worked out', () => {
        expect(forYou({ status: 'check' })).toBe('tax:levers.frEstatePlan.detail');
        expect(forYou({ detailKey: 'none' })).toBe('tax:levers.frEstatePlan.none');
        // « €0 of tax » would be a figure nobody computed
        expect(forYou({ params: { tax: 0, saving: 0 } })).toBeUndefined();
    });
});
