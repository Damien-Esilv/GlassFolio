/**
 * Valuation mode (E34, TGLA-275): how an asset is valued, apart from what it is.
 */
import { describe, it, expect } from 'vitest';
import {
    availableValuationModes,
    defaultValuationMode,
    isMarketValued,
    positionValuationMode,
    valuationModeOf,
} from '../../../../src/services/portfolio/valuationMode';
import { applyInstrumentPatch, validateInstrumentDraft } from '../../../../src/services/instrumentService';
import type { Instrument } from '../../../../src/types';

const instrument = (over: Partial<Instrument> = {}): Instrument => ({
    id: 'i1', ownerId: 'u', name: 'Airbus', type: 'stock', marketIdentifier: { symbol: 'AIR.PA' },
    isMarketReady: true, denominationCurrency: 'EUR', createdAt: '', updatedAt: '', ...over,
});

describe('valuation mode', () => {
    it('keeps the behaviour of instruments saved before E34: other and bond by hand, the rest by the market', () => {
        expect(valuationModeOf(instrument({ type: 'stock' }))).toBe('market');
        expect(valuationModeOf(instrument({ type: 'crypto' }))).toBe('market');
        expect(valuationModeOf(instrument({ type: 'cash' }))).toBe('market');
        expect(valuationModeOf(instrument({ type: 'other' }))).toBe('manual');
        expect(valuationModeOf(instrument({ type: 'bond' }))).toBe('manual');
        expect(valuationModeOf(undefined)).toBe('market');
    });

    it('values the new classes by hand until their engines exist', () => {
        for (const type of ['real_estate', 'collectible', 'private_equity'] as const) {
            expect(defaultValuationMode(type)).toBe('manual');
            expect(availableValuationModes(type)).toEqual(['manual']);
        }
    });

    it('estimates a vehicle by its depreciation curve by default (TGLA-280), or by hand', () => {
        expect(defaultValuationMode('vehicle')).toBe('estimate');
        expect(availableValuationModes('vehicle')).toEqual(['estimate', 'manual']);
        expect(valuationModeOf(instrument({ type: 'vehicle', valuationMode: 'manual' }))).toBe('manual');
    });

    it('lets a precious metal follow its reference price (TGLA-277), by hand by default', () => {
        expect(defaultValuationMode('precious_metal')).toBe('manual');
        expect(availableValuationModes('precious_metal')).toEqual(['manual', 'reference']);
        expect(valuationModeOf(instrument({ type: 'precious_metal', valuationMode: 'reference' }))).toBe('reference');
        expect(availableValuationModes('stock')).not.toContain('reference');
    });

    it('lets a listed asset be valued by hand, but never cash', () => {
        expect(availableValuationModes('stock')).toEqual(['market', 'manual']);
        expect(valuationModeOf(instrument({ valuationMode: 'manual' }))).toBe('manual');
        expect(availableValuationModes('cash')).toEqual(['market']);
        expect(valuationModeOf(instrument({ type: 'cash', valuationMode: 'manual' }))).toBe('market');
    });

    it('reads the mode of a position, and of one cached before E34 from its class', () => {
        expect(positionValuationMode({ type: 'Equity', valuationMode: 'manual' })).toBe('manual');
        expect(positionValuationMode({ type: 'Other' })).toBe('manual');
        expect(positionValuationMode({ type: 'Equity' })).toBe('market');
        expect(isMarketValued('market')).toBe(true);
        expect(isMarketValued('manual')).toBe(false);
    });
});

describe('valuation mode on an instrument patch', () => {
    it('stores a chosen mode, and forgets it with null', () => {
        const manual = applyInstrumentPatch(instrument(), { valuationMode: 'manual' });
        expect(manual.valuationMode).toBe('manual');
        expect('valuationMode' in applyInstrumentPatch(manual, { valuationMode: null })).toBe(false);
    });

    it('drops a stored mode the new type does not allow', () => {
        const manual = instrument({ valuationMode: 'manual' });
        expect('valuationMode' in applyInstrumentPatch(manual, { type: 'cash' })).toBe(false);
        expect(applyInstrumentPatch(manual, { type: 'etf' }).valuationMode).toBe('manual');
    });

    it('refuses a mode the type does not allow, and says a hand-valued asset needs no market data', () => {
        const codes = (draft: Instrument): string[] => validateInstrumentDraft(draft, []).map(issue => issue.code);
        expect(codes(instrument({ type: 'cash', marketIdentifier: { symbol: 'EUR', currencyCode: 'EUR' }, valuationMode: 'manual' })))
            .toContain('INSTRUMENT_VALUATION_MODE_INVALID');
        expect(codes(instrument({ valuationMode: 'manual' }))).toContain('INSTRUMENT_MANUAL_PRICE_ONLY');
        expect(codes(instrument({ type: 'real_estate', marketIdentifier: { symbol: 'APPART-LYON' } }))).toContain('INSTRUMENT_MANUAL_PRICE_ONLY');
    });
});
