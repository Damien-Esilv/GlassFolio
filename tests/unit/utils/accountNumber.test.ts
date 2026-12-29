/** An account is recognised by the last characters of its number: the rest is never kept (TGLA-360). */
import { describe, expect, it } from 'vitest';
import { numberEndingOf } from '../../../src/utils/accountNumber';

describe('numberEndingOf', () => {
    it('keeps the last four characters, whatever the number looks like', () => {
        expect(numberEndingOf('FR76 3000 4000 0312 3456 7890 143')).toBe('0143');
        expect(numberEndingOf('****1234')).toBe('1234');
        expect(numberEndingOf('U-12x9')).toBe('12X9');
        expect(numberEndingOf('87')).toBe('87');
    });

    it('is empty when there is none', () => {
        expect(numberEndingOf('')).toBeUndefined();
        expect(numberEndingOf('••••')).toBeUndefined();
        expect(numberEndingOf(null)).toBeUndefined();
    });
});
