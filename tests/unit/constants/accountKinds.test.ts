import { describe, it, expect } from 'vitest';
import { ACCOUNT_KINDS, accountKindToFields, accountKindsFor, cashKindsFor, fieldsToAccountKind, wrapperNamed } from '../../../src/constants/accountKinds';

describe('account kinds', () => {
    it('one choice sets both the account type and the tax wrapper', () => {
        expect(accountKindToFields('CTO')).toEqual({ type: 'investment', wrapperType: 'CTO' });
        expect(accountKindToFields('PEA')).toEqual({ type: 'investment', wrapperType: 'PEA' });
        expect(accountKindToFields('CRYPTO')).toEqual({ type: 'crypto_spot', wrapperType: 'OTHER' });
        expect(accountKindToFields('CASH')).toEqual({ type: 'checking', wrapperType: 'OTHER' });
        expect(accountKindToFields('LIVRET')).toEqual({ type: 'savings', wrapperType: 'LIVRET' });
        // Any savings account that is not a regulated livret is taxed: no wrapper shields its interest
        expect(accountKindToFields('SAVINGS')).toEqual({ type: 'savings', wrapperType: 'OTHER' });
        expect(accountKindToFields('OTHER')).toEqual({ type: 'other', wrapperType: 'OTHER' });
    });

    it('every kind survives a round trip', () => {
        for (const kind of ACCOUNT_KINDS) {
            const { type, wrapperType } = accountKindToFields(kind);
            expect(fieldsToAccountKind(type, wrapperType)).toBe(kind);
        }
    });

    it('returns a copy, so a caller cannot change the table', () => {
        const fields = accountKindToFields('CTO');
        fields.wrapperType = 'PEA';
        expect(accountKindToFields('CTO').wrapperType).toBe('CTO');
    });

    it('places the other account types of demo and older data under the closest kind', () => {
        expect(fieldsToAccountKind('savings', 'LIVRET')).toBe('LIVRET');
        expect(fieldsToAccountKind('savings', undefined)).toBe('SAVINGS');
        expect(fieldsToAccountKind('savings', 'OTHER')).toBe('SAVINGS');
        expect(fieldsToAccountKind('checking', 'OTHER')).toBe('CASH');
        expect(fieldsToAccountKind('crypto_earn', 'OTHER')).toBe('CRYPTO');
        expect(fieldsToAccountKind('crypto_futures', undefined)).toBe('CRYPTO');
        expect(fieldsToAccountKind('investment', 'PEA_PME')).toBe('PEA');
        expect(fieldsToAccountKind('investment', 'ASSURANCE_VIE')).toBe('AV');
        expect(fieldsToAccountKind('investment', 'PER')).toBe('PER');
        expect(fieldsToAccountKind('investment', undefined)).toBe('CTO');
        expect(fieldsToAccountKind(undefined, undefined)).toBe('OTHER');
    });

    it('offers the wrappers of the country when an account is created (TGLA-360)', () => {
        expect(accountKindsFor('FR').slice(0, 4)).toEqual(['CTO', 'PEA', 'AV', 'PER']);
        expect(accountKindsFor('UK').slice(0, 4)).toEqual(['GIA', 'ISA', 'LISA', 'SIPP']);
        expect(accountKindsFor(null)).toEqual(accountKindsFor('FR'));
    });

    it('recognises a wrapper a broker names, never from a word that only looks like it', () => {
        expect(wrapperNamed('Stocks & Shares ISA')).toBe('ISA');
        expect(wrapperNamed('stocks_isa')).toBe('ISA');
        expect(wrapperNamed('Lifetime ISA')).toBe('LISA');
        expect(wrapperNamed('LISA')).toBe('LISA');
        expect(wrapperNamed('SIPP')).toBe('SIPP');
        expect(wrapperNamed('General Investment Account')).toBe('GIA');
        expect(wrapperNamed('PEA')).toBe('PEA');
        expect(wrapperNamed('PEA-PME')).toBe('PEA_PME');
        for (const other of ['Margin', 'Individual', 'Visa card', 'Pay per use', 'Peacock', 'Roth IRA', 'TFSA', 'Lisa Martin', 'Isa Martin', '', null, undefined]) {
            expect(wrapperNamed(other), String(other)).toBeUndefined();
        }
    });

    it('offers the tax-free livret only in France', () => {
        expect(accountKindsFor('FR')).toContain('LIVRET');
        expect(accountKindsFor('UK')).not.toContain('LIVRET');
        expect(accountKindsFor('UK')).toContain('SAVINGS');
        expect(cashKindsFor('FR')).toEqual(['CASH', 'LIVRET', 'SAVINGS']);
        expect(cashKindsFor('UK')).toEqual(['CASH', 'SAVINGS']);
    });
});
