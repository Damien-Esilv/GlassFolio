/**
 * Rents month by month (Epic E57): what the bank shows for each month a rent is due. A month without its rent is said so
 * and asks the user; the app never decides by itself that a property is vacant.
 */
import { describe, expect, it } from 'vitest';
import { propertyBalance, rentIncome, rentMonths, scpiIncome, type RentDecision, type RentOperation, type RentedProperty } from '../../../../src/services/portfolio/rentTracking';

const studio: RentedProperty = { instrumentId: 'studio', share: 1, tenancy: { monthlyRent: 480, monthlyCharges: 40, dueDay: 5, leaseStart: '2026-01-01' } };
const paid = (id: string, date: string, amount = 520, rawLabel = 'VIR SEPA LEA MARTIN LOYER'): RentOperation => ({ id, date, amount, rawLabel, categoryId: 'rental_income' });
const statusOf = (operations: RentOperation[], today: string, decisions: RentDecision[] = [], property = studio): Record<string, string> =>
    Object.fromEntries(rentMonths({ property, operations, decisions, today }).map(({ month, status }) => [month, status]));

describe('rents month by month', () => {
    it('finds the rent of each month around its due day', () => {
        const months = rentMonths({ property: studio, operations: [paid('jan', '2026-01-06'), paid('feb', '2026-02-04')], decisions: [], today: '2026-02-20' });
        expect(months).toEqual([
            { month: '2026-01', dueDate: '2026-01-05', expected: 520, received: 520, status: 'received', operationIds: ['jan'] },
            { month: '2026-02', dueDate: '2026-02-05', expected: 520, received: 520, status: 'received', operationIds: ['feb'] },
        ]);
    });

    it('counts a rent paid a few days early for the month it is due', () => {
        expect(statusOf([paid('early', '2026-01-30')], '2026-02-10')).toEqual({ '2026-01': 'missing', '2026-02': 'received' });
    });

    it('waits a few days after the due day before saying that a rent is missing', () => {
        expect(statusOf([], '2026-01-08')).toEqual({ '2026-01': 'expected' });
        expect(statusOf([], '2026-01-11')).toEqual({ '2026-01': 'missing' });
    });

    it('adds up a rent paid in several parts, and says when some is still due', () => {
        const parts = [paid('one', '2026-01-05', 300), paid('two', '2026-01-12', 220)];
        expect(rentMonths({ property: studio, operations: parts, decisions: [], today: '2026-01-20' })[0]).toMatchObject({ status: 'received', received: 520, operationIds: ['one', 'two'] });
        expect(rentMonths({ property: studio, operations: parts.slice(0, 1), decisions: [], today: '2026-01-20' })[0]).toMatchObject({ status: 'partial', received: 300 });
    });

    it('falls on the last day of a month too short for the due day', () => {
        const property = { ...studio, tenancy: { ...studio.tenancy, dueDay: 31 } };
        expect(rentMonths({ property, operations: [], decisions: [], today: '2026-03-01' }).map(({ dueDate }) => dueDate)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
    });

    it('leaves out the months before the lease starts and after it ends', () => {
        const property = { ...studio, tenancy: { ...studio.tenancy, leaseStart: '2026-02-01', leaseEnd: '2026-03-31' } };
        expect(Object.keys(statusOf([], '2026-06-15', [], property))).toEqual(['2026-02', '2026-03']);
    });

    it('expects the user’s share of the rent only', () => {
        const [january] = rentMonths({ property: { ...studio, share: 0.5 }, operations: [paid('half', '2026-01-05', 260)], decisions: [], today: '2026-01-20' });
        expect(january).toMatchObject({ expected: 260, received: 260, status: 'received' });
    });

    it('never gives one payment to two properties', () => {
        const used = new Set<string>();
        const operations = [paid('only', '2026-01-05')];
        const first = rentMonths({ property: studio, operations, decisions: [], today: '2026-01-20', used });
        const second = rentMonths({ property: { ...studio, instrumentId: 'other' }, operations, decisions: [], today: '2026-01-20', used });
        expect([first[0].status, second[0].status]).toEqual(['received', 'missing']);
    });

    it('follows the words the user gave for this property, whatever the category', () => {
        const property = { ...studio, tenancy: { ...studio.tenancy, bankLabel: 'Léa Martin' } };
        const operations = [{ ...paid('other', '2026-01-04', 520, 'VIR SEPA PAUL DURAND LOYER') }, { ...paid('hers', '2026-01-06', 520, 'VIR LEA MARTIN'), categoryId: 'other_income' }];
        expect(rentMonths({ property, operations, decisions: [], today: '2026-01-20' })[0].operationIds).toEqual(['hers']);
    });

    it('takes neither a salary nor money going out for a rent', () => {
        const operations = [{ ...paid('salary', '2026-01-05'), categoryId: 'salary' }, paid('out', '2026-01-05', -520)];
        expect(statusOf(operations, '2026-01-20')).toEqual({ '2026-01': 'missing' });
    });
});

describe('what the user answers about a missing rent', () => {
    const answer = (month: string, decision: RentDecision['decision']): RentDecision => ({ instrumentId: 'studio', month, decision });

    it('keeps it as late or set aside for that month only', () => {
        expect(statusOf([], '2026-02-20', [answer('2026-01', 'late')])).toEqual({ '2026-01': 'late', '2026-02': 'missing' });
        expect(statusOf([], '2026-02-20', [answer('2026-01', 'ignored')])).toEqual({ '2026-01': 'ignored', '2026-02': 'missing' });
    });

    it('expects nothing more once the tenant has left', () => {
        expect(statusOf([], '2026-03-20', [answer('2026-02', 'tenant_left')])).toEqual({ '2026-01': 'missing', '2026-02': 'tenant_left' });
    });

    it('is forgotten when the rent comes in after all', () => {
        expect(statusOf([paid('late', '2026-01-25')], '2026-01-28', [answer('2026-01', 'late')])).toEqual({ '2026-01': 'received' });
    });

    it('does not read the answers about another property', () => {
        expect(statusOf([], '2026-01-20', [{ ...answer('2026-01', 'ignored'), instrumentId: 'other' }])).toEqual({ '2026-01': 'missing' });
    });
});

describe('income of a let property', () => {
    it('tells what the bank shows from what is only expected', () => {
        const months = rentMonths({ property: studio, operations: [paid('jan', '2026-01-05')], decisions: [], today: '2026-02-20' });
        expect(rentIncome(studio, months)).toEqual({ monthly: 520, origin: 'bank', receivedTotal: 520, expectedTotal: 1040, monthsReceived: 1 });
        expect(rentIncome(studio, rentMonths({ property: studio, operations: [], decisions: [], today: '2026-01-20' }))).toMatchObject({ monthly: 520, origin: 'estimate', monthsReceived: 0 });
    });

    it('estimates a short let from its night rate and its occupancy', () => {
        const holiday: RentedProperty = { instrumentId: 'sea', share: 1, tenancy: { nightlyRate: 75, occupancyPercent: 60 } };
        // 75 × 60 % × 365 / 12
        expect(rentIncome(holiday, rentMonths({ property: holiday, operations: [], decisions: [], today: '2026-01-20' }))).toMatchObject({ monthly: 1368.75, origin: 'estimate' });
        // No rent is due on a given day: nothing is ever missing
        expect(rentMonths({ property: holiday, operations: [], decisions: [], today: '2026-03-20' })).toEqual([]);
    });
});

describe('months the bank says nothing about', () => {
    const months = (coverage: { start: string; end: string } | null, operations: RentOperation[] = []): Record<string, string> =>
        Object.fromEntries(rentMonths({ property: studio, operations, decisions: [], today: '2026-04-20', coverage }).map(({ month, status }) => [month, status]));

    it('are left out before its first operation', () => {
        expect(months({ start: '2026-02-20', end: '2026-04-19' })).toEqual({ '2026-03': 'missing', '2026-04': 'missing' });
    });

    it('are not missing after its last one: the account may not be up to date', () => {
        expect(months({ start: '2026-01-01', end: '2026-03-06' })).toEqual({ '2026-01': 'missing', '2026-02': 'missing', '2026-03': 'expected', '2026-04': 'expected' });
    });

    it('are all left out without a bank account', () => {
        expect(months(null)).toEqual({});
    });
});

describe('what a let property costs each month', () => {
    it('says how much of its loan the rent pays, and what is left to add', () => {
        expect(propertyBalance({ rent: 520, loanPayment: 427.08, costs: 80.83 })).toEqual({ rent: 520, loanPayment: 427.08, costs: 80.83, effort: -12.09, selfFinancing: 121.8, paysForItself: true });
        expect(propertyBalance({ rent: 520, loanPayment: 640, costs: 60 })).toMatchObject({ effort: 180, selfFinancing: 81.3, paysForItself: false });
    });

    it('covers its loan yet still asks for money once the costs are counted', () => {
        expect(propertyBalance({ rent: 700, loanPayment: 650, costs: 100 })).toMatchObject({ effort: 50, paysForItself: false });
    });

    it('has no share of a loan to pay when there is no loan', () => {
        expect(propertyBalance({ rent: 520, loanPayment: 0, costs: 100 })).toMatchObject({ selfFinancing: null, effort: -420, paysForItself: true });
    });
});

describe('income of SCPI parts', () => {
    const scpi = { subscriptionPrice: 200, distributionRatePercent: 6, entitlementMonths: 5 };
    const parts = { parts: 50, boughtAt: '2026-01-15', today: '2026-12-26' };

    it('follows the distribution rate on the subscription price', () => {
        expect(scpiIncome({ ...parts, scpi })).toEqual({ monthly: 50, paidOut: true, startsAt: '2026-06-15' });
    });

    it('starts only after the entitlement period', () => {
        expect(scpiIncome({ ...parts, scpi, today: '2026-04-01' })).toEqual({ monthly: 0, paidOut: true, startsAt: '2026-06-15' });
    });

    it('stays in a life insurance contract, and is nil in bare ownership', () => {
        expect(scpiIncome({ ...parts, scpi: { ...scpi, holding: 'life_insurance' } })).toMatchObject({ monthly: 50, paidOut: false });
        expect(scpiIncome({ ...parts, scpi: { ...scpi, holding: 'bare_ownership' } })).toMatchObject({ monthly: 0, paidOut: false });
    });

    it('is unknown without a price or a rate', () => {
        expect(scpiIncome({ ...parts, scpi: { subscriptionPrice: 200 } })).toBeNull();
    });
});
