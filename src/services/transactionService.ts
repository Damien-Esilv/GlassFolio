import { Transaction, TransactionFilter } from '../types';
import { UnifiedTransaction, Account, Institute, TransactionType } from '../types';
import { db, delay } from './db';
import { convertToLegacyTransaction } from './transformers';
import { isAssetClassMatch } from '../constants/assetClasses';
import { transactionRepository } from './repositories';
import { ManualEntryInput, ManualEntryKind, recordManualEntry } from './import/manualEntryService';
import { OperationDeleteResult, OperationUpdateResult, UpdateOperationOptions, deleteOperation, updateOperation } from './import/operationEditService';

/** The types an entry can be recorded with: the others only describe rows of the journal. */
const KIND_BY_LEGACY_TYPE: Partial<Record<Transaction['type'], ManualEntryKind>> = {
    Buy: 'buy',
    Sell: 'sell',
    Deposit: 'deposit',
    Withdrawal: 'withdrawal',
    Fee: 'fee',
};

/** A legacy transaction as a manual entry: trades keep quantity and price, cash moves their total. */
const legacyToManualEntry = (tx: Transaction, accountId: string): ManualEntryInput => {
    const kind = KIND_BY_LEGACY_TYPE[tx.type];
    if (!kind) throw new Error('invalid_kind');
    const isTrade = kind === 'buy' || kind === 'sell';
    return {
        accountId,
        kind,
        date: tx.date,
        ...(isTrade
            ? { symbol: tx.symbol, name: tx.instrument, quantity: tx.amount, price: tx.price }
            : { amount: tx.total || tx.amount * (tx.price || 1) }),
        ...(tx.fees > 0 ? { fees: tx.fees } : {}),
        ...(tx.currency ? { currency: tx.currency } : {}),
    };
};

const BANK_MOVEMENT_TYPES: ReadonlySet<TransactionType> = new Set(['DEPOSIT', 'WITHDRAW', 'INCOME', 'EXPENSE', 'TRANSFER']);

/** A movement of a checking or savings account (balance statements stay visible). */
const isBankOperation = (tx: UnifiedTransaction, accounts: Map<string, Account>): boolean => {
    const type = accounts.get(tx.accountId)?.type;
    return (type === 'checking' || type === 'savings') && BANK_MOVEMENT_TYPES.has(tx.type);
};

export const transactionService = {
    getTransactions: async (filter?: TransactionFilter): Promise<Transaction[]> => {
        await delay(200);

        // Read from UnifiedTransaction storage (new imports)
        const unifiedTxs = db.getUnifiedTransactions();
        const accounts = db.getAccounts();
        const institutes = db.getInstitutes();
        const instruments = db.getInstruments();

        // BOLT OPTIMIZATION:
        // Pre-build O(1) Map lookups for accounts, institutes, and instruments to avoid N repeated
        // localStorage reads/JSON parsing calls to db.getInstrumentById and O(N * M) array searches.
        const accountMap = new Map(accounts.map(a => [a.id, a]));
        const instituteMap = new Map(institutes.map(i => [i.id, i]));
        const instrumentMap = new Map(instruments.map(i => [i.id, i]));

        // Movements of checking and savings accounts belong to the cash flow (Epic E52): left out unless asked
        const showBankOperations = filter?.includeBankOperations === true;
        const visibleTxs = showBankOperations
            ? unifiedTxs
            : unifiedTxs.filter(tx => !isBankOperation(tx, accountMap));

        // Convert to legacy format
        let transactions = visibleTxs.map(tx =>
            convertToLegacyTransaction(tx, accountMap, instituteMap, instrumentMap)
        );

        if (transactions.length === 0 && unifiedTxs.length === 0) {
            transactions = await transactionRepository.getAll();
        }

        if (filter) {
            const searchQueryLower = filter.searchQuery ? filter.searchQuery.toLowerCase() : null;
            const hasDateFilter = Boolean(filter.dateRange && filter.dateRange !== 'All');
            const now = hasDateFilter ? new Date() : null;
            const nowTime = now ? now.getTime() : 0;
            const currentYear = now ? now.getFullYear() : 0;
            const hasAssetClassFilter = Boolean(filter.assetClass && filter.assetClass !== 'All');
            const hasSideFilter = Boolean(filter.side && filter.side !== 'All');
            const hasSourceFilter = Boolean(filter.source && filter.source !== 'All');
            const hasCurrencyFilter = Boolean(filter.currency && filter.currency !== 'All');
            const hasStatusFilter = Boolean(filter.status && filter.status !== 'All');

            transactions = transactions.filter(tx => {
                if (searchQueryLower) {
                    const matches =
                        tx.instrument.toLowerCase().includes(searchQueryLower) ||
                        tx.symbol.toLowerCase().includes(searchQueryLower) ||
                        tx.id.toLowerCase().includes(searchQueryLower);
                    if (!matches) return false;
                }

                if (hasDateFilter) {
                    const txDate = new Date(tx.date);
                    const diffTime = Math.abs(nowTime - txDate.getTime());
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                    if (filter.dateRange === 'Last 30 Days' && diffDays > 30) return false;
                    if (filter.dateRange === 'Last 90 Days' && diffDays > 90) return false;
                    if (filter.dateRange === 'YTD' && txDate.getFullYear() !== currentYear) return false;
                }

                if (hasAssetClassFilter) {
                    if (!isAssetClassMatch(tx.assetClass, filter.assetClass!)) return false;
                }

                if (hasSideFilter && tx.type !== filter.side) return false;
                if (hasSourceFilter && tx.source !== filter.source) return false;
                if (hasCurrencyFilter && tx.currency !== filter.currency) return false;
                if (hasStatusFilter && tx.status !== filter.status) return false;

                return true;
            });
        }

        return transactions.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    },

    /**
     * Records operations given in the legacy shape. Each one goes through the manual entry path (TGLA-268):
     * its own batch (undone from the import history), validation and position recalculation.
     * Identical operations are kept (two equal trades on one day are real). Throws on the first refused one.
     */
    addTransactions: async (newTxs: Transaction[]): Promise<void> => {
        const accounts = db.getAccounts();
        /** The account named on the transaction, else one in its currency, else the first one. */
        const accountFor = (tx: Transaction) => {
            const named = tx.accountName?.trim().toLowerCase();
            return (named ? accounts.find(a => a.name.trim().toLowerCase() === named) : undefined)
                ?? accounts.find(a => a.defaultCurrency?.toUpperCase() === tx.currency?.toUpperCase())
                ?? accounts[0];
        };

        for (const tx of newTxs) {
            const account = accountFor(tx);
            if (!account) throw new Error('account_not_found');
            const input = legacyToManualEntry(tx, account.id);
            const result = await recordManualEntry(input, { allowDuplicate: true });
            if (result.success === false) throw new Error(result.error);
        }
    },

    checkDuplicates: async (_limit = 1000): Promise<Transaction[]> => {
        // Return all transactions for duplicate checking
        const unified = db.getUnifiedTransactions();
        const accounts = db.getAccounts();
        const institutes = db.getInstitutes();
        const instruments = db.getInstruments();

        const accountMap = new Map(accounts.map(a => [a.id, a]));
        const instituteMap = new Map(institutes.map(i => [i.id, i]));
        const instrumentMap = new Map(instruments.map(i => [i.id, i]));

        return unified.map(tx => convertToLegacyTransaction(tx, accountMap, instituteMap, instrumentMap));
    },

    /**
     * Edits one stored operation (TGLA-271): rebuilt through the manual entry path (signs, total with fees,
     * currency, account by id, row hash), replaced atomically, positions recalculated.
     */
    updateTransaction: (id: string, input: ManualEntryInput, options?: UpdateOperationOptions): Promise<OperationUpdateResult> =>
        updateOperation(id, input, options),

    /**
     * Deletes one stored operation (TGLA-270): atomic, positions recalculated; a synced one is remembered
     * so the next sync does not bring it back, and a batch left empty is marked undone.
     */
    deleteTransaction: (id: string): Promise<OperationDeleteResult> => deleteOperation(id),
};

