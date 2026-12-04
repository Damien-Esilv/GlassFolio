import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../../../../src/services/db';
import { applyBankLoans, toLiability } from '../../../../src/services/liabilities/bankLoans';
import { capitalDue } from '../../../../src/services/liabilities/liabilityService';
import type { WoobLoan } from '../../../../src/services/connectors/woobClient';

const loan = (overrides: Partial<WoobLoan> = {}): WoobLoan => ({
    id: 'loan-1', label: 'PRET IMMO', kind: 'amortizing', currency: 'EUR', remaining: '150000', principal: '200000', rate: '1.85',
    startDate: '2020-03-01', maturityDate: '2040-03-01', durationMonths: 240, paymentsLeft: 160, nextPaymentAmount: '995.42',
    nextPaymentDate: '2026-12-05', insuranceAmount: null, insuranceRate: '0.3', ...overrides,
});

describe('loans read from the bank (TGLA-288)', () => {
    beforeEach(() => { localStorage.clear(); db.saveLiabilities([]); });

    it('creates a loan from the bank figures and counts the bank capital due', () => {
        const created = toLiability(loan(), 'conn', '2026-12-04T10:00:00.000Z');
        expect(created).toMatchObject({ principal: 200000, annualRate: 1.85, durationMonths: 240, externalId: 'loan-1', connectionId: 'conn', syncedRemaining: 150000 });
        expect(created?.insurance).toEqual({ mode: 'initial', annualRate: 0.3 });
        expect(capitalDue(created!, '2026-12-04')).toBe(150000);
        expect(capitalDue(created!, '2026-01-01')).not.toBe(150000);
    });

    it('estimates missing terms and skips a loan with no capital', () => {
        const revolving = toLiability(loan({ kind: 'revolving', principal: null, rate: null, startDate: null, maturityDate: null, durationMonths: null, paymentsLeft: 10 }), 'conn', '2026-12-04T10:00:00.000Z');
        expect(revolving).toMatchObject({ principal: 150000, annualRate: 0, startDate: '2026-12-04', durationMonths: 10, kind: 'revolving' });
        expect(toLiability(loan({ remaining: null, principal: null }), 'conn', '2026-12-04T10:00:00.000Z')).toBeNull();
    });

    it('updates only the capital due of a loan already known, keeping the user terms', () => {
        expect(applyBankLoans('conn', [loan()], '2026-12-04T10:00:00.000Z')).toEqual({ created: 1, updated: 0 });
        db.saveLiabilities(db.getLiabilities().map(item => ({ ...item, annualRate: 1.7, share: 0.5 })));
        expect(applyBankLoans('conn', [loan({ remaining: '149000', rate: '9' })], '2027-01-04T10:00:00.000Z')).toEqual({ created: 0, updated: 1 });
        const [stored] = db.getLiabilities();
        expect(stored).toMatchObject({ annualRate: 1.7, share: 0.5, syncedRemaining: 149000, syncedAt: '2027-01-04T10:00:00.000Z' });
    });
});
