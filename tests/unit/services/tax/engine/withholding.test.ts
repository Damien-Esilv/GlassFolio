/**
 * Tax withheld on dividends and interest, when the broker writes it on a line of its own (TGLA-360): it goes with the
 * income it was taken from.
 */
import { describe, expect, it } from 'vitest';
import { withholdingByIncome } from '../../../../../src/services/tax/engine/withholding';
import type { EnrichedTransaction } from '../../../../../src/services/tax/engine/transactions';

const row = (id: string, date: string, fields: Partial<EnrichedTransaction>): EnrichedTransaction => ({
    id, transactionDate: `${date}T00:00:00.000Z`, accountId: 'broker', instrumentId: 'AAPL', batchId: 'b', type: 'INCOME', subType: 'DIVIDEND', amountPrimary: '10', isFiscal: true, ...fields,
} as EnrichedTransaction);
const withheld = (id: string, date: string, amount: string, fields: Partial<EnrichedTransaction> = {}): EnrichedTransaction =>
    row(id, date, { type: 'EXPENSE', subType: 'WITHHOLDING_TAX', amountPrimary: amount, ...fields });
const read = (...rows: EnrichedTransaction[]): Record<string, number> => Object.fromEntries(withholdingByIncome(rows));

describe('withholdingByIncome', () => {
    it('goes with the income of the same asset, in the same account, on the same day', () => {
        expect(read(
            row('march', '2025-03-14', {}), row('june', '2025-06-13', {}),
            row('elsewhere', '2025-06-13', { accountId: 'other' }), row('msft', '2025-06-13', { instrumentId: 'MSFT' }),
            withheld('tax', '2025-06-13', '-1.5'),
        )).toEqual({ june: 1.5 });
    });

    it('goes with the last income before it when it is booked later, and lowers it when it is given back', () => {
        expect(read(row('march', '2025-03-14', {}), row('june', '2025-06-13', {}), withheld('tax', '2025-06-13', '-3'), withheld('back', '2025-07-20', '1.5'))).toEqual({ june: 1.5 });
        // A few days before the income it is about
        expect(read(row('june', '2025-06-13', {}), withheld('tax', '2025-06-11', '-1.5'))).toEqual({ june: 1.5 });
    });

    it('reads the tax of a file that writes every amount without a sign', () => {
        expect(read(row('june', '2025-06-13', {}), withheld('tax', '2025-06-13', '1.5'))).toEqual({ june: 1.5 });
    });

    it('leaves out a tax without an income near it, and the fees of the account', () => {
        expect(read(row('june', '2023-06-13', {}), withheld('late', '2025-06-13', '-1.5'))).toEqual({});
        expect(read(row('june', '2025-06-13', {}), row('fee', '2025-06-13', { type: 'EXPENSE', subType: undefined, amountPrimary: '-2' }))).toEqual({});
    });

    it('is worth nothing once all of it was given back', () => {
        expect(read(row('june', '2025-06-13', {}), withheld('tax', '2025-06-13', '-1.5'), withheld('back', '2025-06-20', '1.5'))).toEqual({});
    });
});
