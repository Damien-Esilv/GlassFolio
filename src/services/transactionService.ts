import { Transaction, TransactionFilter } from '../types';
import { UnifiedTransaction, Account, TransactionType } from '../types';
import { compareIsoDates } from '../utils/date';
import { db } from './db';
import { derived } from './storage/derived';
import { convertToLegacyTransaction } from './transformers';
import { isAssetClassMatch } from '../constants/assetClasses';
import { transactionRepository } from './repositories';

const BANK_MOVEMENT_TYPES: ReadonlySet<TransactionType> = new Set(['DEPOSIT', 'WITHDRAW', 'INCOME', 'EXPENSE', 'TRANSFER']);

/** A movement of a checking or savings account (balance statements stay visible). */
const isBankOperation = (tx: UnifiedTransaction, accounts: ReadonlyMap<string, Account>): boolean => {
    const type = accounts.get(tx.accountId)?.type;
    return (type === 'checking' || type === 'savings') && BANK_MOVEMENT_TYPES.has(tx.type);
};

const byId = <T extends { id: string }>(records: readonly T[]): Map<string, T> => new Map(records.map(record => [record.id, record]));
const latestFirst = (a: Transaction, b: Transaction): number => compareIsoDates(b.date, a.date);

/**
 * The journal as the pages show it, latest first. Movements of checking and savings accounts belong to the cash flow
 * (Epic E52): left out unless asked.
 */
const operations = derived((includeBankOperations: boolean): readonly Transaction[] => {
    const [accounts, institutes, instruments] = [byId(db.getAccounts()), byId(db.getInstitutes()), byId(db.getInstruments())];
    return db.getUnifiedTransactions()
        .filter(tx => includeBankOperations || !isBankOperation(tx, accounts))
        .map(tx => convertToLegacyTransaction(tx, accounts, institutes, instruments))
        .sort(latestFirst);
});

export const transactionService = {
    /** Without a filter, the same list until the journal changes: nobody changes it. */
    getTransactions: async (filter?: TransactionFilter): Promise<readonly Transaction[]> => {
        let transactions = operations(filter?.includeBankOperations === true);
        // What an account opened with a first version still holds
        if (db.getUnifiedTransactions().length === 0) {
            const older = await transactionRepository.getAll();
            if (older.length > 0) transactions = older.sort(latestFirst);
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

        return transactions;
    },
};
