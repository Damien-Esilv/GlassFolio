/** The kind of a let property follows how it is let in the portfolio (TGLA-391). */
import { describe, expect, it } from 'vitest';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';

describe('rentalKindOf', () => {
    it('follows the portfolio, and only claims what it knows', () => {
        const { rentalKindOf } = getJurisdiction('FR');
        expect([undefined, 'unfurnished', 'furnished', 'tourist'].map(letting => rentalKindOf(letting as Parameters<typeof rentalKindOf>[0]))).toEqual(['unfurnished', 'unfurnished', 'longTerm', 'touristUnclassified']);
        expect(getJurisdiction('UK').rentalKindOf('furnished')).toBe('let');
    });
});
