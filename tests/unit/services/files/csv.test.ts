/** CSV written by the app: what a spreadsheet must read back as text, as a number, and never as a formula (OWASP). */
import { describe, expect, it } from 'vitest';
import { csvRow } from '../../../../src/services/files/csv';

describe('csvRow', () => {
    it('quotes what would break a line and leaves the rest as is', () => {
        expect(csvRow(['ETH', 'Smith, "Bob"', 'a;b', 'two\nlines', 12.5, undefined, null])).toBe('ETH,"Smith, ""Bob""","a;b","two\nlines",12.5,,');
    });

    it('never lets a text start a formula, whatever hides it, and keeps negative amounts as numbers', () => {
        expect(csvRow(['=1+1', '   =1+1', '@SUM(A1)', '-1+2', '\t=1', '-50.25', -50.25])).toBe("'=1+1,'   =1+1,'@SUM(A1),'-1+2,'\t=1,-50.25,-50.25");
    });
});
