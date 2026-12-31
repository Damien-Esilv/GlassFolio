import { Transaction, TransactionFilter } from '../types';
import { UnifiedTransaction, Account, Institute, TransactionType } from '../types';
import { db, delay } from './db';
import { convertToLegacyTransaction } from './transformers';
import { isAssetClassMatch } from '../constants/assetClasses';
import { transactionRepository } from './repositories';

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
};
