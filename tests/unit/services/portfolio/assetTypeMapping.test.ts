import { describe, it, expect } from 'vitest';
import { instrumentTypeToPositionType } from '../../../../src/services/portfolio/assetTypeMapping';
import { isAssetClassMatch } from '../../../../src/constants/assetClasses';

describe('instrumentTypeToPositionType', () => {
    it.each([
        ['stock', 'Equity'],
        ['etf', 'ETF'],
        ['fund', 'ETF'],
        ['crypto', 'Crypto'],
        ['cash', 'Cash'],
        ['bond', 'Bond'],
        ['precious_metal', 'PreciousMetal'],
        ['real_estate', 'RealEstate'],
        ['collectible', 'Collectible'],
        ['vehicle', 'Vehicle'],
        ['private_equity', 'PrivateEquity'],
        ['other', 'Other'],
    ] as const)('maps %s to %s', (type, expected) => {
        expect(instrumentTypeToPositionType(type)).toBe(expected);
    });

    it('keeps a row without instrument as an equity', () => {
        expect(instrumentTypeToPositionType(undefined)).toBe('Equity');
    });

    it('produces classes the Positions filters recognise, including Other', () => {
        expect(isAssetClassMatch(instrumentTypeToPositionType('other'), 'Other')).toBe(true);
        expect(isAssetClassMatch(instrumentTypeToPositionType('other'), 'ETFs')).toBe(false);
        expect(isAssetClassMatch(instrumentTypeToPositionType('fund'), 'ETFs')).toBe(true);
    });

    it('gives each E34 type its own class in the filters, not Other (TGLA-275)', () => {
        const classes: Array<[Parameters<typeof instrumentTypeToPositionType>[0], string]> = [
            ['bond', 'Bonds'], ['precious_metal', 'PreciousMetals'], ['real_estate', 'RealEstate'],
            ['collectible', 'Collectibles'], ['vehicle', 'Vehicles'], ['private_equity', 'PrivateEquity'],
        ];
        for (const [type, classId] of classes) {
            expect(isAssetClassMatch(instrumentTypeToPositionType(type), classId)).toBe(true);
            expect(isAssetClassMatch(instrumentTypeToPositionType(type), 'Other')).toBe(false);
        }
    });
});
