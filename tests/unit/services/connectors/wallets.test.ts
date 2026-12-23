/**
 * Adding a watch-only wallet (TGLA-359): one definition of the blockchains offered and one way to add a wallet, shared by
 * the settings and by the AI tool.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});

import { addWallet, connectionService, proposedWalletStart, suggestWalletStart, WALLET_CHAINS, WALLET_KINDS, walletChainOf, type NewWallet } from '../../../../src/services/connectors';
import { db } from '../../../../src/services/db';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { vaultService } from '../../../../src/services/security/vaultService';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const EVM = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const SOL = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';
const THOR = 'thor1v8d6kaw8c5efmkqsurcnl43c8m2mmdcnzucjv8';

const wallet = (fields: Partial<NewWallet> = {}): NewWallet => ({ chain: 'evm', label: 'MetaMask', addresses: EVM, currency: 'EUR', ...fields });
const row = (fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
    id: `utx-${Math.random()}`, ownerId: 'u', accountId: 'acc', instrumentId: '', batchId: 'file', rowHash: '', type: 'BUY', rawType: 'buy',
    amountPrimary: '100', quantity: '1', assetSymbol: 'ETH', transactionDate: '2025-03-10T12:00:00.000Z', sourceOrigin: 'CSV', isSynthetic: false,
    isFiscal: true, createdAt: '2025-03-10T12:00:00.000Z', updatedAt: '2025-03-10T12:00:00.000Z', version: 1, ...fields,
} as UnifiedTransaction);

beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('wallets@example.test', 'Wallet-Test-Key-2026!#xx', 'Wallets');
    db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'Ledger', type: 'wallet' } as never]);
    db.saveAccounts([{ id: 'acc', ownerId: 'u', instituteId: 'inst', name: 'Ledger', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never]);
});

describe('blockchains offered', () => {
    it('checks the addresses of each one', () => {
        expect(WALLET_CHAINS).toEqual(['bitcoin', 'evm', 'solana', 'thorchain']);
        const valid = { bitcoin: BTC, evm: EVM, solana: SOL, thorchain: THOR };
        for (const chain of WALLET_CHAINS) {
            expect(WALLET_CHAINS.filter(other => WALLET_KINDS[other].isValid(valid[chain]))).toEqual([chain]);
        }
    });

    it('does not take a Bitcoin address of the old format for a Solana one, written with the same letters', () => {
        expect(WALLET_KINDS.solana.isValid('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa')).toBe(false);
        expect(WALLET_KINDS.solana.isValid('11111111111111111111111111111111')).toBe(true);
    });

    it('tells a wallet from a broker or a bank', () => {
        expect(WALLET_CHAINS.map(chain => walletChainOf(WALLET_KINDS[chain].sourceId))).toEqual(WALLET_CHAINS);
        expect(walletChainOf('snaptrade')).toBeUndefined();
        expect(walletChainOf('woob')).toBeUndefined();
    });
});

describe('addWallet', () => {
    it('creates a crypto account named after the wallet, and reads the whole history', async () => {
        const result = await addWallet(wallet({ chain: 'thorchain', label: ' Vultisig ', addresses: `${THOR}\n${THOR}`, currency: 'USD' }));
        if (!result.success) throw new Error(result.error);
        const account = db.getAccounts().find(item => item.name === 'Vultisig');
        expect(account).toMatchObject({ type: 'crypto_spot', defaultCurrency: 'USD' });
        expect(db.getInstitutes().find(item => item.id === account?.instituteId)).toMatchObject({ name: 'Vultisig', type: 'wallet' });
        expect(result.connection).toMatchObject({
            sourceId: 'wallet_thor', label: 'Vultisig', mode: 'history', publicParams: { addresses: [THOR] }, accountMap: { wallet: account?.id },
        });
        expect(result.connection.historyStartDate).toBeUndefined();
    });

    it('records it in the account chosen, from the day chosen', async () => {
        const result = await addWallet(wallet({ accountId: 'acc', startDate: '2025-02-01' }));
        expect(result).toMatchObject({ success: true, connection: { mode: 'history', historyStartDate: '2025-02-01', accountMap: { wallet: 'acc' } } });
        expect(db.getAccounts()).toHaveLength(1);
    });

    it('follows its balance only when the history is not wanted', async () => {
        const result = await addWallet(wallet({ accountId: 'acc', history: false, startDate: '2025-02-01' }));
        if (!result.success) throw new Error(result.error);
        expect(result.connection.mode).toBe('holdings');
        expect(result.connection.historyStartDate).toBeUndefined();
    });

    it('refuses what it cannot follow, and creates nothing', async () => {
        const refused = async (fields: Partial<NewWallet>): Promise<string> => {
            const result = await addWallet(wallet(fields));
            return result.success ? 'added' : result.error;
        };
        const many = Array.from({ length: 21 }, (_, index) => `0x${String(index).padStart(40, '0')}`).join(' ');
        expect(await refused({ chain: 'dogecoin' as never })).toBe('unknown_chain');
        expect(await refused({ label: '  ' })).toBe('label');
        expect(await refused({ addresses: ' , ' })).toBe('addresses');
        expect(await refused({ addresses: `${EVM} ${BTC}` })).toBe('addresses');
        expect(await refused({ addresses: many })).toBe('too_many');
        expect(await refused({ accountId: 'gone' })).toBe('account_missing');
        expect(await refused({ startDate: '01/02/2025' })).toBe('start_date');
        expect(await refused({ startDate: '2025-02-31' })).toBe('start_date');
        expect(await refused({ startDate: '2999-01-01' })).toBe('start_date');
        expect(await connectionService.listConnections()).toEqual([]);
        expect(db.getAccounts()).toHaveLength(1);
        expect(db.getInstitutes()).toHaveLength(1);
    });

    it('refuses an address another wallet already follows: it would count twice', async () => {
        await addWallet(wallet({ accountId: 'acc' }));
        expect(await addWallet(wallet({ label: 'Again', addresses: `0x${'1'.repeat(40)} ${EVM.toLowerCase()}` }))).toEqual({ success: false, error: 'already_followed', wallet: 'MetaMask' });
        expect(await connectionService.listConnections()).toHaveLength(1);
        expect(db.getAccounts()).toHaveLength(1);
    });
});

describe('first day proposed for an account that already has operations', () => {
    it('is the day after the last operation a file or an entry gave of these coins', () => {
        db.saveUnifiedTransactions([
            row({}),
            row({ transactionDate: '2025-04-30T23:30:00.000Z', assetSymbol: 'usdc' }),
            row({ transactionDate: '2026-01-01T12:00:00.000Z', assetSymbol: 'BTC' }),
        ]);
        expect(suggestWalletStart('evm', 'acc')).toBe('2025-05-01');
        expect(suggestWalletStart('bitcoin', 'acc')).toBe('2026-01-02');
        expect(suggestWalletStart('solana', 'acc')).toBe('2025-05-01');
        expect(suggestWalletStart('thorchain', 'acc')).toBe('');
    });

    it('leaves out what was read on a blockchain and the reconciled balances: they never count twice', () => {
        db.saveUnifiedTransactions([
            row({ sourceOrigin: 'API', metadata: { chain: 'ethereum', txHash: '0x01' }, type: 'DEPOSIT' }),
            row({ type: 'BALANCE_ADJUSTMENT', isSynthetic: true, isFiscal: false }),
        ]);
        expect(suggestWalletStart('evm', 'acc')).toBe('');
        expect(suggestWalletStart('evm', 'nowhere')).toBe('');
    });

    it('is proposed for a wallet followed so far by its balance; one already read keeps the day it has', async () => {
        db.saveUnifiedTransactions([row({ transactionDate: '2025-04-30T12:00:00.000Z' })]);
        const added = async (fields: Partial<NewWallet>) => {
            const result = await addWallet(wallet({ accountId: 'acc', ...fields }));
            if (!result.success) throw new Error(result.error);
            return result.connection;
        };
        expect(proposedWalletStart(await added({ history: false }))).toBe('2025-05-01');
        expect(proposedWalletStart(await added({ addresses: `0x${'2'.repeat(40)}` }))).toBe('');
        expect(proposedWalletStart(await added({ addresses: `0x${'3'.repeat(40)}`, startDate: '2024-01-01' }))).toBe('2024-01-01');
    });
});
