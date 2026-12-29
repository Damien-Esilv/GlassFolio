/** The kind of a let property follows how it is let in the portfolio (TGLA-391), SCPI parts included (TGLA-396). */
import { describe, expect, it } from 'vitest';
import type { RealEstateDetails } from '../../../../../src/types';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';

const flat = (letting?: RealEstateDetails['letting']): RealEstateDetails => ({ kind: 'real_estate', nature: 'apartment', use: 'long_let', ...(letting ? { letting } : {}) });
const parts = (holding?: NonNullable<RealEstateDetails['scpi']>['holding']): RealEstateDetails => ({ kind: 'real_estate', nature: 'scpi', ...(holding ? { scpi: { holding } } : {}) });

describe('rentalKindOf', () => {
    it('follows the portfolio, and only claims what it knows', () => {
        const { rentalKindOf } = getJurisdiction('FR');
        expect([undefined, 'unfurnished', 'furnished', 'tourist'].map(letting => rentalKindOf(flat(letting as RealEstateDetails['letting'])))).toEqual(['unfurnished', 'unfurnished', 'longTerm', 'touristUnclassified']);
        expect(getJurisdiction('UK').rentalKindOf(flat('furnished'))).toBe('let');
    });

    it('leaves out what brings no rent to declare', () => {
        const { rentalKindOf } = getJurisdiction('FR');
        expect([undefined, 'direct', 'life_insurance', 'bare_ownership'].map(holding => rentalKindOf(parts(holding as Parameters<typeof parts>[0])))).toEqual(['scpi', 'scpi', null, null]);
        expect(rentalKindOf({ kind: 'real_estate', nature: 'apartment', use: 'main_residence' })).toBeNull();
        // French companies: nothing the British return has a box for
        expect(getJurisdiction('UK').rentalKindOf(parts())).toBeNull();
    });
});
