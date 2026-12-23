/** Numbers written the way the journal keeps them: plain decimal text, never an exponent. */
import { describe, expect, it } from 'vitest';
import { decimalText } from '../../../src/utils/decimal';

describe('decimalText', () => {
    it('writes a number without an exponent, whatever its size', () => {
        expect([0, 2, -0.5, 1e-7, 1.23e-12, 5000000000.1, 1e21].map(decimalText))
            .toEqual(['0', '2', '-0.5', '0.0000001', '0.00000000000123', '5000000000.1', '1000000000000000000000']);
    });

    it('drops the noise of binary arithmetic, not the figures', () => {
        expect(decimalText(0.1 + 0.2)).toBe('0.3');
        expect(decimalText(1234.56789012345)).toBe('1234.56789012345');
    });
});
