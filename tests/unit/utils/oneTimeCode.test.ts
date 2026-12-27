/** Reading a code out of whatever was pasted or filled in (TGLA-407). */
import { describe, expect, it } from 'vitest';
import { readOneTimeCode } from '../../../src/utils/oneTimeCode';

describe('readOneTimeCode', () => {
    it.each([
        ['123456', '123456'],
        ['  123456\n', '123456'],
        ['123 456', '123456'],
        ['123-456', '123456'],
        ['123\u00a0456', '123456'],
        ['Your verification code is 123456. It is valid for 60 minutes.', '123456'],
        ['Sent on 2026-12-27: 048213 est votre code', '048213'],
        ['Order 99887766, code 123456', '123456'],
    ])('finds the code in %j', (pasted, code) => {
        expect(readOneTimeCode(pasted)).toBe(code);
    });

    it('lets a code be typed digit by digit, and nothing but digits', () => {
        expect(readOneTimeCode('1')).toBe('1');
        expect(readOneTimeCode('12a4')).toBe('124');
        expect(readOneTimeCode('1234567')).toBe('123456');
        expect(readOneTimeCode('no code here')).toBe('');
    });
});
