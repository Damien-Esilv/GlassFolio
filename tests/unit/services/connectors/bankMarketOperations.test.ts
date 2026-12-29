/**
 * Operations of securities accounts and PEA read by the bank worker (TGLA-360). Every bank fills them its own way: the
 * samples below have the shape each Woob module gives.
 */
import { describe, expect, it } from 'vitest';
import { readMarketOperations } from '../../../../src/services/connectors/sources/bankMarketOperations';
import type { WoobMovedSecurity, WoobOperation } from '../../../../src/services/connectors/woobClient';

const AIR_LIQUIDE = { isin: 'FR0000120073', symbol: 'AI.PA', name: 'AIR LIQUIDE' };
const MONDE = { isin: 'FR0011869353', name: 'Amundi PEA Monde (MSCI World) UCITS ETF' };

const security = (fields: Partial<WoobMovedSecurity>): WoobMovedSecurity =>
    ({ isin: null, code: null, name: null, quantity: null, unitValue: null, marketValue: null, ...fields });

const operation = (raw: string, amount: string | null, fields: Partial<WoobOperation> = {}): WoobOperation => ({
    id: 'op-1', date: '2026-03-12', bookingDate: '2026-03-13', valueDate: null, amount, label: raw, raw, type: 'bank', category: null, securities: [], ...fields,
});

const read = (...operations: WoobOperation[]) => readMarketOperations(operations, { externalAccountId: 'pea-1', currency: 'EUR', known: [AIR_LIQUIDE, MONDE] });
const one = (raw: string, amount: string | null, fields: Partial<WoobOperation> = {}) => read(operation(raw, amount, fields))[0];

describe('trades', () => {
    it('adds the commission to a gross amount, and finds the ISIN by the name of a line held (Fortuneo)', () => {
        const bought = one('Achat Comptant', '-1500', { commission: '2.9', securities: [security({ name: 'Air Liquide', quantity: '10', unitValue: '150' })] });
        expect(bought).toMatchObject({ externalId: 'op-1', day: '2026-03-12', currency: 'EUR', cash: -1502.9 });
        expect(bought.activity).toMatchObject({
            externalAccountId: 'pea-1', externalId: 'op-1', date: '2026-03-12T00:00:00.000Z', type: 'BUY', rawType: 'Achat Comptant',
            isin: 'FR0000120073', symbol: 'AI.PA', quantity: '10', price: '150', fee: '2.9', amount: '-1502.9', currency: 'EUR',
        });
    });

    it('finds the fee inside a net amount (Bourse Direct)', () => {
        const bought = one('AIR LIQUIDE - Achat Comptant', '-1502.90', { securities: [security({ name: 'AIR LIQUIDE', quantity: '10', unitValue: '150' })] });
        expect(bought.activity).toMatchObject({ type: 'BUY', price: '150', fee: '2.9', amount: '-1502.9' });
        const sold = one('AIR LIQUIDE - Vente Comptant', '1497.10', { securities: [security({ name: 'AIR LIQUIDE', quantity: '-10', unitValue: '150' })] });
        expect(sold.activity).toMatchObject({ type: 'SELL', quantity: '10', price: '150', fee: '2.9', amount: '1497.1' });
        expect(sold.cash).toBe(1497.1);
    });

    it('works the price out of the amount when the bank gives none (LCL, BforBank, CMSO)', () => {
        // Their module puts the name of the operation where the name of the security goes
        const bought = one('ACHAT COMPTANT', '-452.45', { securities: [security({ isin: 'FR0011869353', code: 'FR0011869353', name: 'ACHAT COMPTANT', quantity: '10', marketValue: '-452.45' })] });
        expect(bought.activity).toMatchObject({ type: 'BUY', isin: 'FR0011869353', name: MONDE.name, quantity: '10', price: '45.245', amount: '-452.45' });
        expect(bought.activity?.fee).toBeUndefined();
    });

    it('reads the direction in the sign when the label is only the name of the security (Milleis)', () => {
        const sold = one('ABIVAX', '199', { type: 'order', securities: [security({ isin: 'FR0012333284', name: 'ABIVAX', quantity: '20', unitValue: '10' })] });
        expect(sold.activity).toMatchObject({ type: 'SELL', isin: 'FR0012333284', name: 'ABIVAX', price: '10', fee: '1' });
        // A name that holds a banking word is not a deposit
        const bought = one('CREDIT AGRICOLE SA', '-130', { securities: [security({ isin: 'FR0000045072', name: 'CREDIT AGRICOLE SA', quantity: '10', unitValue: '13' })] });
        expect(bought.activity).toMatchObject({ type: 'BUY', price: '13', quantity: '10' });
        expect(bought.activity?.fee).toBeUndefined();
    });

    it('keeps the currency of a trade the bank gives in another one (Degiro)', () => {
        const bought = one('Achat 3 Apple Inc@200 USD (US0378331005)', null, {
            originalAmount: '-600', originalCurrency: 'USD', securities: [security({ isin: 'US0378331005', name: 'Apple Inc', quantity: '3' })],
        });
        expect(bought).toMatchObject({ currency: 'USD', cash: -600, activity: { type: 'BUY', price: '200', quantity: '3', currency: 'USD', amount: '-600' } });
    });

    it('does not take a price in another currency for the price paid', () => {
        const bought = one('Achat', '-552', { securities: [security({ isin: 'US0378331005', name: 'Apple Inc', quantity: '3', unitValue: '200' })] });
        expect(bought.activity).toMatchObject({ price: '184', amount: '-552' });
    });

    it('reads a subscription, a redemption and a purchase with no amount', () => {
        const fund = [security({ isin: MONDE.isin, name: MONDE.name, quantity: '2', unitValue: '45' })];
        expect(one('SOUSCRIPTION OPCVM', '-90', { securities: fund }).activity).toMatchObject({ type: 'BUY', price: '45' });
        expect(one('RACHAT OPCVM', '90', { securities: fund }).activity).toMatchObject({ type: 'SELL', price: '45' });
        expect(one('Achat Comptant', '0', { commission: '1', securities: fund })).toMatchObject({ cash: -91, activity: { amount: '-91', fee: '1' } });
    });

    it('names a security sold since from what the bank says, when nothing else identifies it', () => {
        const sold = one('Vente Comptant', '500', { securities: [security({ name: 'Société Été & Fils', quantity: '10', unitValue: '50' })] });
        expect(sold.activity).toMatchObject({ type: 'SELL', symbol: 'SOCIETE-ETE-FILS', name: 'Société Été & Fils' });
        expect(sold.activity?.isin).toBeUndefined();
    });

    it('does not record a trade whose number of shares is not given, but knows the money moved (Linebourse)', () => {
        const bought = one('ACHAT COMPTANT AIR LIQUIDE (FR0000120073)', '-1502.90', { securities: [security({ isin: 'FR0000120073' })] });
        expect(bought).toEqual({ externalId: 'op-1', day: '2026-03-12', currency: 'EUR', cash: -1502.9, incomplete: true });
    });
});

describe('incomes, money and fees', () => {
    it('reads a dividend with its security, however the bank calls it', () => {
        const coupon = one('ENCAISSEMENT COUPON AIR LIQUIDE (FR0000120073)', '14.40', { securities: [security({ isin: 'FR0000120073' })] });
        expect(coupon).toMatchObject({ cash: 14.4, activity: { type: 'INCOME', subType: 'DIVIDEND', isin: 'FR0000120073', name: 'AIR LIQUIDE', amount: '14.4' } });
        expect(one('DIVIDENDE', '3', { securities: [security({ name: 'AIR LIQUIDE', quantity: '10' })] }).activity).toMatchObject({ type: 'INCOME', subType: 'DIVIDEND', quantity: '10' });
    });

    it('reads interest, a tax withheld abroad and the fees of the account', () => {
        expect(one('INTERETS CREDITEURS', '1.20').activity).toMatchObject({ type: 'INCOME', subType: 'INTEREST', amount: '1.2' });
        expect(one('INTERETS CREDITEURS', '1.20').activity?.symbol).toBeUndefined();
        expect(one('RETENUE A LA SOURCE', '-3', { securities: [security({ isin: 'US0378331005', name: 'Apple Inc' })] }).activity)
            .toMatchObject({ type: 'EXPENSE', subType: 'WITHHOLDING_TAX', isin: 'US0378331005', amount: '-3' });
        for (const label of ['DROITS DE GARDE', 'TAXE SUR LES TRANSACTIONS FINANCIERES ACHAT', 'PRELEVEMENTS SOCIAUX']) {
            const fee = one(label, '-12').activity;
            expect(fee).toMatchObject({ type: 'EXPENSE', amount: '-12' });
            expect(fee?.subType).toBeUndefined();
        }
    });

    it('reads money paid in and taken out', () => {
        expect(one('VERSEMENT', '1000').activity).toMatchObject({ type: 'DEPOSIT', subType: 'FIAT_DEPOSIT', amount: '1000', quantity: '1000', price: '1' });
        expect(one('VIREMENT SEPA', '-500').activity).toMatchObject({ type: 'WITHDRAW', subType: 'FIAT_WITHDRAWAL', amount: '-500', quantity: '500' });
        expect(one('VERSEMENT', '1000').activity?.symbol).toBeUndefined();
    });

    it('counts the money of what it cannot name, without inventing a deposit', () => {
        expect(one('OPERATION DIVERSE', '-7.5')).toEqual({ externalId: 'op-1', day: '2026-03-12', currency: 'EUR', cash: -7.5 });
        expect(one('INFORMATION', null)).toBeUndefined();
    });
});

describe('shares moved without a trade', () => {
    it('reads a split, and leaves a transfer of shares to the positions of the bank', () => {
        const shares = (quantity: string): WoobMovedSecurity[] => [security({ isin: 'FR0000120073', name: 'AIR LIQUIDE', quantity })];
        expect(one('DIVISION DU NOMINAL', null, { securities: shares('9') }))
            .toMatchObject({ cash: 0, activity: { type: 'BALANCE_ADJUSTMENT', subType: 'SPLIT', quantity: '9', adjusts: 'increase', amount: '0' } });
        expect(one('REGROUPEMENT', null, { securities: shares('-9') }).activity).toMatchObject({ subType: 'SPLIT', quantity: '9', adjusts: 'decrease' });
        expect(one('VIREMENT DE TITRES', null, { securities: shares('10') })).toEqual({ externalId: 'op-1', day: '2026-03-12', currency: 'EUR', cash: 0 });
    });

    it('drops an operation the bank cancelled, and keeps the one that replaced it', () => {
        const line = { securities: [security({ isin: 'FR0000120073', name: 'AIR LIQUIDE' })] };
        const operations = read(
            operation('DIVIDENDE', '14.40', { ...line, id: 'a' }),
            operation('ANNULATION DIVIDENDE', '-14.40', { ...line, id: 'b' }),
            operation('DIVIDENDE', '13.10', { ...line, id: 'c' }),
        );
        expect(operations.map(item => [item.externalId, item.cash, item.activity?.amount])).toEqual([['a', 14.4, undefined], ['b', -14.4, undefined], ['c', 13.1, '13.1']]);
    });

    it('gives each security of one operation its own row', () => {
        const [first, second] = read(operation('ACHAT', '-300', { securities: [
            security({ isin: 'FR0000120073', name: 'AIR LIQUIDE', quantity: '1', unitValue: '150', marketValue: '-150' }),
            security({ isin: MONDE.isin, name: MONDE.name, quantity: '3', unitValue: '50', marketValue: '-150' }),
        ] }));
        expect([first.externalId, first.cash, first.activity?.amount]).toEqual(['op-1', -300, '-150']);
        expect([second.externalId, second.cash, second.activity?.externalId, second.activity?.quantity]).toEqual(['op-1:1', 0, 'op-1:1', '3']);
    });
});
