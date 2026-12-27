/** The demo's micro-business (Epic E63 — TGLA-413) is one the app could have recorded, and stays below the limits. */
import { describe, expect, it } from 'vitest';
import { buildDemoBusinesses } from '../../../src/services/mockData.business';
import { buildDemoHousehold } from '../../../src/services/mockData.household';
import { frBusiness } from '../../../src/services/tax/jurisdictions/fr/business';

describe('demo business', () => {
    const now = new Date('2026-12-27T10:00:00Z');
    const businesses = buildDemoBusinesses(now);

    it('covers the two last complete years, held by the partner of the demo', () => {
        expect(businesses.map(({ taxYear }) => taxYear)).toEqual(['2024', '2025']);
        const people = buildDemoHousehold(now).members.map(({ id }) => id);
        for (const { holderId } of businesses) expect(people).toContain(holderId);
        expect(new Set(businesses.map(({ id }) => id)).size).toBe(businesses.length);
    });

    it('only has figures and dates its kind accepts', () => {
        for (const { kind, amounts, startDate, taxYear } of businesses) {
            expect(frBusiness.kinds).toContain(kind);
            for (const field of Object.keys(amounts)) expect(frBusiness.fields(kind)).toContain(field);
            if (startDate) expect(startDate.slice(0, 4)).toBe(taxYear);
        }
        expect(frBusiness.profit(businesses.slice(1), '2025')).toBe(2_772);
    });
});
