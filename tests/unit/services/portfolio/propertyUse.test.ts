/**
 * What a property is and what it is used for (Epic E57): two separate facts, so that a parking space can be let and a
 * flat can be vacant. Properties saved before keep their meaning when they are read.
 */
import { describe, expect, it } from 'vitest';
import { buildRealEstateDetails, isFrenchPostalCode, isLet, propertyKindOf, realEstateDetailsOf } from '../../../../src/services/portfolio/realEstate';
import type { RealEstateDetails } from '../../../../src/types';

/** A property as it was saved before E57 */
const saved = (details: Record<string, unknown>): RealEstateDetails | null =>
    realEstateDetailsOf({ details: { kind: 'real_estate', ...details } as unknown as RealEstateDetails });

describe('nature and use of a property', () => {
    it('are told apart: a parking space can be let, a flat can be vacant', () => {
        expect(buildRealEstateDetails({ nature: 'parking', use: 'long_let' })).toEqual({ ok: true, details: { kind: 'real_estate', nature: 'parking', use: 'long_let' } });
        expect(buildRealEstateDetails({ nature: 'apartment', use: 'vacant' })).toEqual({ ok: true, details: { kind: 'real_estate', nature: 'apartment', use: 'vacant' } });
        expect(buildRealEstateDetails({ nature: 'castle' as 'house' })).toEqual({ ok: false, error: 'invalid_property_type' });
        expect(buildRealEstateDetails({ nature: 'house', use: 'squat' as 'vacant' })).toEqual({ ok: false, error: 'invalid_use' });
    });

    it('only a long or a short let is let: a vacant property brings no rent', () => {
        expect([isLet({ use: 'long_let' }), isLet({ use: 'short_let' })]).toEqual([true, true]);
        expect([isLet({ use: 'vacant' }), isLet({ use: 'main_residence' }), isLet({}), isLet(null)]).toEqual([false, false, false, false]);
    });

    it('reads the properties saved before without losing anything', () => {
        expect(saved({ propertyType: 'rental', dwelling: 'apartment', letting: 'furnished', commune: 'Villeurbanne' }))
            .toEqual({ kind: 'real_estate', nature: 'apartment', use: 'long_let', letting: 'furnished', commune: 'Villeurbanne' });
        expect(saved({ propertyType: 'rental', dwelling: 'house', letting: 'tourist' })).toMatchObject({ nature: 'house', use: 'short_let', letting: 'tourist' });
        expect(saved({ propertyType: 'main_residence', dwelling: 'house' })).toMatchObject({ nature: 'house', use: 'main_residence' });
        // Flat or house was optional: nothing is made up
        expect(saved({ propertyType: 'secondary' })).toEqual({ kind: 'real_estate', nature: 'dwelling', use: 'secondary' });
        expect(saved({ propertyType: 'land' })).toEqual({ kind: 'real_estate', nature: 'land' });
        expect(saved({ propertyType: 'scpi' })).toEqual({ kind: 'real_estate', nature: 'scpi' });
        expect(saved({ propertyType: 'castle' })).toBeNull();
    });

    it('still accepts the former words from an AI client or a backup', () => {
        expect(buildRealEstateDetails({ propertyType: 'rental', dwelling: 'apartment', letting: 'unfurnished' }))
            .toEqual({ ok: true, details: { kind: 'real_estate', nature: 'apartment', use: 'long_let', letting: 'unfurnished' } });
    });

    it('gives the tax rules one kind for each property', () => {
        expect(propertyKindOf({ nature: 'parking', use: 'long_let' })).toBe('rental');
        expect(propertyKindOf({ nature: 'apartment', use: 'main_residence' })).toBe('main_residence');
        expect(propertyKindOf({ nature: 'apartment', use: 'vacant' })).toBe('vacant');
        expect(propertyKindOf({ nature: 'scpi' })).toBe('scpi');
        expect(propertyKindOf({ nature: 'land' })).toBe('land');
    });
});

describe('the tenancy of a let property', () => {
    const tenancy = { monthlyRent: 520, monthlyCharges: 40, dueDay: 5, leaseStart: '2025-04-01', leaseEnd: '2026-03-31', bankLabel: 'LEA MARTIN' };

    it('is kept for a let property, and dropped for the others', () => {
        expect(buildRealEstateDetails({ nature: 'apartment', use: 'long_let', tenancy })).toMatchObject({ ok: true, details: { tenancy } });
        const vacant = buildRealEstateDetails({ nature: 'apartment', use: 'vacant', tenancy });
        expect(vacant.ok && 'tenancy' in vacant.details).toBe(false);
    });

    it('takes a night rate and an occupancy for a short let', () => {
        expect(buildRealEstateDetails({ nature: 'apartment', use: 'short_let', tenancy: { nightlyRate: 75, occupancyPercent: 60 } }))
            .toMatchObject({ ok: true, details: { tenancy: { nightlyRate: 75, occupancyPercent: 60 } } });
    });

    it.each([
        ['a rent below zero', { monthlyRent: -1 }],
        ['a due day after the 31st', { monthlyRent: 520, dueDay: 32 }],
        ['a lease that ends before it starts', { leaseStart: '2026-01-01', leaseEnd: '2025-12-31' }],
        ['a day that does not exist', { leaseStart: '2026-02-30' }],
        ['more nights than there are', { nightlyRate: 75, occupancyPercent: 101 }],
    ])('refuses %s', (_case, wrong) => {
        expect(buildRealEstateDetails({ nature: 'apartment', use: 'long_let', tenancy: wrong })).toEqual({ ok: false, error: 'invalid_tenancy' });
    });
});

describe('SCPI parts', () => {
    const scpi = { managementCompany: 'Corum', subscriptionPrice: 1135, withdrawalPrice: 998.8, distributionRatePercent: 6.05, foreignSharePercent: 100, entitlementMonths: 6, holding: 'direct' as const };

    it('keep what a statement says about them, and only them', () => {
        expect(buildRealEstateDetails({ nature: 'scpi', scpi })).toEqual({ ok: true, details: { kind: 'real_estate', nature: 'scpi', scpi } });
        const house = buildRealEstateDetails({ nature: 'house', use: 'secondary', scpi });
        expect(house.ok && 'scpi' in house.details).toBe(false);
    });

    it('refuse a share above 100 % and an unknown way of holding them', () => {
        expect(buildRealEstateDetails({ nature: 'scpi', scpi: { foreignSharePercent: 120 } })).toEqual({ ok: false, error: 'invalid_scpi' });
        expect(buildRealEstateDetails({ nature: 'scpi', scpi: { holding: 'mattress' as 'direct' } })).toEqual({ ok: false, error: 'invalid_scpi' });
    });
});

describe('a property in the United Kingdom', () => {
    it('takes a British postcode, written the usual way', () => {
        expect(buildRealEstateDetails({ nature: 'house', use: 'long_let', postalCode: 'sw1a 1aa' })).toMatchObject({ ok: true, details: { postalCode: 'SW1A 1AA' } });
        expect(buildRealEstateDetails({ nature: 'house', postalCode: 'M11AE' })).toMatchObject({ ok: true, details: { postalCode: 'M1 1AE' } });
        expect(buildRealEstateDetails({ nature: 'house', postalCode: 'SW1A' })).toEqual({ ok: false, error: 'invalid_postal_code' });
    });

    it('is not looked up among the French sales', () => {
        expect([isFrenchPostalCode('69003'), isFrenchPostalCode('SW1A 1AA'), isFrenchPostalCode(undefined)]).toEqual([true, false, false]);
    });
});
