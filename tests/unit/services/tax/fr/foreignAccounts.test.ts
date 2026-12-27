/**
 * Form 3916 / 3916-bis (TGLA-360): one return per account or contract abroad, for each year it is opened, held, used or
 * closed (CGI, art. 1649 A, 1649 AA and 1649 bis C). Frame numbers are those of the 2026 form.
 */
import { describe, expect, it } from 'vitest';
import type { Account, Institute, UnifiedTransaction } from '../../../../../src/types/types.backend';
import { DIRECTORY_VERIFIED_AT } from '../../../../../src/config/institutionDirectory';
import { foreignAccountReturns } from '../../../../../src/services/tax/jurisdictions/fr/foreignAccounts';

const institution = (id: string, type: Institute['type'], country: string | undefined, extra: Partial<Institute> = {}): Institute =>
    ({ id, name: id, type, ...(country ? { country } : {}), ...extra }) as Institute;
const account = (id: string, instituteId: string, extra: Partial<Account> = {}): Account =>
    ({ id, name: id, instituteId, type: 'investment', isActive: true, ...extra }) as Account;
const operation = (accountId: string, transactionDate: string): UnifiedTransaction => ({ id: `${accountId}-${transactionDate}`, accountId, transactionDate }) as UnifiedTransaction;

const returnsOf = (institutes: Institute[], accounts: Account[], options: { year?: string; transactions?: UnifiedTransaction[] } = {}) =>
    foreignAccountReturns({ institutes, accounts, transactions: options.transactions ?? [] }, options.year ?? '2025');
const declared = (...args: Parameters<typeof returnsOf>): string[] => returnsOf(...args).sheet?.rows?.map(row => row.key) ?? [];
const answers = (row: { boxes: Array<{ boxId: string; labelKey: string; text?: string; textKey?: string }> }): string[][] =>
    row.boxes.map(box => [box.boxId, box.labelKey.replace('tax:report.boxes.3916.', ''), box.text ?? box.textKey?.replace(/^tax:report\.(foreign\.)?/, '') ?? '']);

describe('accounts held abroad', () => {
    it('fills in one return for each account of a broker, with its frame numbers', () => {
        const broker = institution('IBKR', 'broker', 'IE', { legalName: 'Interactive Brokers Ireland Limited', address: '10 Earlsfort Terrace, Dublin 2' });
        const { sheet } = returnsOf([broker], [
            account('PEA', 'IBKR', { openedAt: '2019-05-02', numberEnding: '1234' }),
            account('Cash', 'IBKR', { type: 'checking' }),
        ]);
        expect(sheet!.rows!.map(row => row.title)).toEqual(['IBKR · PEA', 'IBKR · Cash']);
        expect(answers(sheet!.rows![0])).toEqual([
            ['2', 'nature', 'kinds.bank'],
            ['3.1', 'number', 'numberEnding'],
            ['3.1', 'features', 'features.other'],
            ['3.1', 'opened', '2019-05-02'],
            ['3.1', 'organisation', 'Interactive Brokers Ireland Limited'],
            ['3.1', 'address', '10 Earlsfort Terrace, Dublin 2'],
            ['3.1', 'country', 'transactions:importWizard.context.countries.IE'],
        ]);
        expect(answers(sheet!.rows![1]).slice(1, 4)).toEqual([['3.1', 'number', 'numberToCopy'], ['3.1', 'features', 'features.current'], ['3.1', 'opened', 'toComplete']]);
    });

    it('declares an account for the year it was closed, even without any operation, then no more', () => {
        const closed = account('Closed', 'IBKR', { isActive: false, openedAt: '2020-01-01', closedAt: '2025-03-31' });
        const institutes = [institution('IBKR', 'broker', 'IE')];
        expect(answers(returnsOf(institutes, [closed]).sheet!.rows![0])).toContainEqual(['3.1', 'closed', '2025-03-31']);
        expect(declared(institutes, [closed], { year: '2024' })).toEqual(['Closed']);
        expect(declared(institutes, [closed], { year: '2026' })).toEqual([]);
        // The closing date comes later than the year declared: the account was still open
        expect(answers(returnsOf(institutes, [closed], { year: '2024' }).sheet!.rows![0]).some(([, label]) => label === 'closed')).toBe(false);
    });

    it('declares an account said closed without a date only for a year it was used in', () => {
        const old = account('Old', 'IBKR', { isActive: false });
        const institutes = [institution('IBKR', 'broker', 'IE')];
        expect(declared(institutes, [old])).toEqual([]);
        expect(declared(institutes, [old], { transactions: [operation('Old', '2025-02-01T00:00:00Z')] })).toEqual(['Old']);
        expect(declared(institutes, [old], { transactions: [operation('Old', '2024-02-01T00:00:00Z')] })).toEqual([]);
    });

    it('leaves out accounts in France, opened later, of an unknown country, and wallets whose keys the holder keeps', () => {
        const institutes = [institution('Bourso', 'bank', 'FR'), institution('IBKR', 'broker', 'IE'), institution('Unknown', 'broker', undefined), institution('Ledger', 'wallet', 'US')];
        const accounts = [account('Fr', 'Bourso'), account('Later', 'IBKR', { openedAt: '2026-01-05' }), account('Where', 'Unknown'), account('Cold', 'Ledger', { type: 'crypto_spot' })];
        expect(returnsOf(institutes, accounts)).toEqual({ ticks: [], incomplete: [] });
    });

    it('names a platform of the official list by its code, and gives the name, address and website of another', () => {
        const { sheet, incomplete } = returnsOf(
            [institution('Binance', 'exchange', 'MT'), institution('Bitget', 'exchange', 'SC', { legalName: 'Bitget Limited', address: 'Victoria, Mahé', website: 'https://www.bitget.com' })],
            [account('Spot', 'Binance', { type: 'crypto_spot', openedAt: '2021-02-03' }), account('Main', 'Bitget', { type: 'crypto_spot', openedAt: '2024-01-01' })],
        );
        const [listed, other] = sheet!.rows!;
        expect(answers(listed)).toEqual([
            ['2', 'nature', 'kinds.digital_assets'], ['4.1', 'numberOrEmail', 'numberToCopy'], ['4.1', 'opened', '2021-02-03'], ['4.2', 'listedPlatform', '001 BINANCE'],
        ]);
        expect(answers(other).slice(3)).toEqual([
            ['4.2', 'platform', 'Bitget Limited'], ['4.2', 'platformAddress', 'Victoria, Mahé'], ['4.2', 'country', 'transactions:importWizard.context.countries.SC'],
            ['4.2', 'website', 'https://www.bitget.com'],
        ]);
        expect(incomplete).toEqual([]);
    });

    it('asks for the website of a platform out of the list, which the form wants too', () => {
        const bitget = institution('Bitget', 'exchange', 'SC', { address: 'Victoria, Mahé' });
        expect(returnsOf([bitget], [account('Main', 'Bitget', { type: 'crypto_spot', openedAt: '2024-01-01' })]).incomplete).toEqual(['Bitget · Main']);
    });

    it('explains why a wallet is missing from the list, only to someone who holds one', () => {
        const notes = (institutes: Institute[]) => returnsOf(institutes, [account('CTO', 'Courtier')]).sheet!.notes!.map(note => note.key);
        const broker = institution('Courtier', 'broker', 'IE');
        expect(notes([broker])).toEqual(['frForeignPerAccount', 'frForeignToState']);
        expect(notes([broker, institution('Ledger', 'wallet', undefined)])).toEqual(['frForeignPerAccount', 'frForeignToState', 'frForeignWallets']);
    });

    it.each([['Crypto.com', '012 CRYPTO.COM'], ['coinbase', '009 COINBASE EXCHANGE'], ['Kraken Pro', '020 KRAKEN'], ['OKX Europe', '025 OKX'], ['Gate', '016 GATE.IO'], ['HTX (Huobi)', '018 HUOBI GLOBAL']])(
        'recognises %s in the official list',
        (name, code) => {
            const { sheet } = returnsOf([institution(name, 'exchange', 'IE')], [account('Spot', name, { type: 'crypto_spot' })]);
            expect(answers(sheet!.rows![0])).toContainEqual(['4.2', 'listedPlatform', code]);
        },
    );

    it('does not take a name that only looks like one of the list', () => {
        const { sheet } = returnsOf([institution('Krakenfield Bank', 'exchange', 'IE')], [account('Spot', 'Krakenfield Bank', { type: 'crypto_spot' })]);
        expect(answers(sheet!.rows![0]).some(([, label]) => label === 'listedPlatform')).toBe(false);
    });

    it('declares the crypto account of a broker as digital assets, apart from its securities account', () => {
        const { sheet } = returnsOf([institution('Neo', 'broker', 'DE')], [account('Titres', 'Neo'), account('Crypto', 'Neo', { type: 'crypto_spot' })]);
        expect(sheet!.rows!.map(row => answers(row)[0][2])).toEqual(['kinds.bank', 'kinds.digital_assets']);
    });

    it('puts a life insurance contract in frame 7, and leaves what only the insurer knows to be copied', () => {
        const { sheet, ticks } = returnsOf([institution('Lux Vie', 'broker', 'LU')], [account('Contrat', 'Lux Vie', { wrapperType: 'ASSURANCE_VIE', openedAt: '2018-06-01', numberEnding: 'AB12' })]);
        expect(answers(sheet!.rows![0])).toEqual([
            ['2', 'nature', 'kinds.insurance'], ['7', 'contract', 'Contrat'], ['7', 'contractReference', 'numberEnding'], ['7', 'insurer', 'Lux Vie'], ['7', 'insurerAddress', 'toComplete'],
            ['7', 'country', 'transactions:importWizard.context.countries.LU'], ['7', 'coverStart', '2018-06-01'], ['7', 'coverMonths', 'toComplete'], ['7', 'premiums', 'toComplete'], ['7', 'surrenderValue', 'toComplete'],
        ]);
        expect(ticks).toEqual(['foreign_contracts']);
    });

    it('says which boxes of the income return to tick, and which accounts lack a date or an address', () => {
        const both = returnsOf(
            [institution('IBKR', 'broker', 'IE', { address: 'Dublin' }), institution('Lux Vie', 'broker', 'LU')],
            [account('PEA', 'IBKR', { openedAt: '2019-05-02' }), account('CTO', 'IBKR'), account('Contrat', 'Lux Vie', { wrapperType: 'ASSURANCE_VIE', openedAt: '2018-06-01' })],
        );
        expect(both.ticks).toEqual(['foreign_contracts', 'foreign_accounts']);
        expect(both.incomplete).toEqual(['IBKR · CTO', 'Lux Vie · Contrat']);
    });

    it('proposes the name, address and country of a known institution, and says where they come from (TGLA-392)', () => {
        const { sheet, incomplete } = returnsOf([institution('Degiro', 'broker', undefined)], [account('Titres', 'Degiro', { openedAt: '2022-03-04' })]);
        expect(answers(sheet!.rows![0]).slice(4)).toEqual([
            ['3.1', 'organisation', 'flatexDEGIRO Bank Dutch Branch'],
            ['3.1', 'address', 'Amstelplein 1, 1096 HA Amsterdam'],
            ['3.1', 'country', 'transactions:importWizard.context.countries.NL'],
        ]);
        expect(sheet!.notes).toContainEqual({ key: 'frForeignProposed', params: { names: 'Degiro', date: DIRECTORY_VERIFIED_AT } });
        expect(incomplete).toEqual([]);
    });

    it('keeps what the user wrote over what it knows', () => {
        const { sheet } = returnsOf([institution('Degiro', 'broker', 'NL', { legalName: 'Mon courtier BV', address: 'Rue 1, Utrecht' })], [account('Titres', 'Degiro')]);
        expect(answers(sheet!.rows![0]).slice(4, 6)).toEqual([['3.1', 'organisation', 'Mon courtier BV'], ['3.1', 'address', 'Rue 1, Utrecht']]);
        expect(sheet!.notes!.map(({ key }) => key)).not.toContain('frForeignProposed');
    });

    it('declares the shares and crypto-assets a French branch does not hold', () => {
        const revolut = [institution('Revolut', 'bank', 'FR')];
        const accounts = [account('Courant', 'Revolut', { type: 'checking' }), account('Actions', 'Revolut'), account('Crypto', 'Revolut', { type: 'crypto_spot' })];
        expect(declared(revolut, accounts)).toEqual(['Actions', 'Crypto']);
    });

    it('explains what an account held by a branch in France changes, when the institution has one', () => {
        const notes = (name: string, country: string) => returnsOf([institution(name, 'bank', country)], [account('Courant', name, { type: 'checking' })]).sheet!.notes!.map(({ key }) => key);
        expect(notes('N26', 'DE')).toContain('frForeignBranch');
        expect(notes('Wise', 'BE')).not.toContain('frForeignBranch');
    });

    it('gives the first operation as the latest opening day possible, still to be completed', () => {
        const { sheet, incomplete } = returnsOf([institution('Degiro', 'broker', 'NL')], [account('Titres', 'Degiro')], { transactions: [operation('Titres', '2024-05-06T09:00:00Z'), operation('Titres', '2023-02-01T09:00:00Z')] });
        expect(sheet!.rows![0].boxes.find(({ labelKey }) => labelKey.endsWith('.opened'))).toMatchObject({ textKey: 'tax:report.foreign.openedBefore', textParams: { date: '2023-02-01' } });
        expect(incomplete).toEqual(['Degiro · Titres']);
    });
});
