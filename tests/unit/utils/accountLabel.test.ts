/** The name of an account, with its bank (Epic E60 — TGLA-433). */
import { describe, expect, it } from 'vitest';
import { accountLabel } from '../../../src/utils/accountLabel';

const banks = new Map([['tr', { name: 'Trade Republic' }], ['bg', { name: 'Bitget' }]]);
const label = (instituteId: string, name: string): string => accountLabel({ instituteId, name }, banks);

describe('accountLabel', () => {
    it('adds the bank, so that two « Crypto » accounts stay apart', () => {
        expect(label('bg', 'Crypto')).toBe('Bitget · Crypto');
        expect(label('unknown', 'Crypto')).toBe('Crypto');
    });

    it('does not repeat a bank the account is named after', () => {
        expect(label('tr', 'Trade Republic')).toBe('Trade Republic');
        expect(label('tr', 'Trade republic CTO')).toBe('Trade republic CTO');
        // Another word that only starts the same
        expect(label('bg', 'Bitgetter')).toBe('Bitget · Bitgetter');
    });
});
