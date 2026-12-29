import React, { useState, useMemo, useEffect, useRef } from 'react';
import { SkeletonTableRows } from '../components/ui/skeleton/Skeleton';
import { Link } from 'react-router-dom';
import { useData } from '../context/DataContext';
import Button from '../components/Button';
import Pager from '../components/ui/Pager';
import { Download, Search, Edit2, Copy, AlertTriangle } from 'lucide-react';
import { transactionService } from '../services/transactionService';
import { Transaction, TRANSACTION_TYPES } from '../types';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/currency';
import { ASSET_CLASSES_CONFIG } from '../constants/assetClasses';
import { staggerDelayMs } from '../constants/animations';
import ManualEntryDialog from '../components/import/ManualEntryDialog';
import type { ManualEntryInput } from '../services/import/manualEntryService';
import { getEditableOperation } from '../services/import/operationEditService';

/** Operations per page: a wallet or a broker followed for years holds thousands of them */
const PAGE_SIZE = 50;

/** Label of each type of operation, in the badge and in the filter */
const TYPE_LABELS: Record<Transaction['type'], string> = {
   Buy: 'buy',
   Sell: 'sell',
   Deposit: 'deposit',
   Withdrawal: 'withdrawal',
   Income: 'income',
   Fee: 'fee',
   Transfer: 'transfer',
   Adjustment: 'adjustment',
};

const Transactions: React.FC = () => {
    const { t } = useTranslation();
    const { transactions: globalTransactions } = useData();
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';

   const [searchQuery, setSearchQuery] = useState('');
   const [dateRange, setDateRange] = useState('All');
   const [assetClass, setAssetClass] = useState('All');
   const [side, setSide] = useState('All');
   const [source, setSource] = useState('All');
   const [currency, setCurrency] = useState('All');
   const [showBankOperations, setShowBankOperations] = useState(false);

   const [filteredTransactions, setFilteredTransactions] = useState<Transaction[]>([]);
   // The page belongs to one set of filters: another set starts again from its first page
   const filterKey = JSON.stringify([searchQuery, dateRange, assetClass, side, source, currency, showBankOperations]);
   const [chosenPage, setChosenPage] = useState({ filterKey, page: 0 });
   const pageCount = Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE));
   const page = chosenPage.filterKey === filterKey ? Math.min(chosenPage.page, pageCount - 1) : 0;
   const pageStart = page * PAGE_SIZE;
   const pageTransactions = filteredTransactions.slice(pageStart, pageStart + PAGE_SIZE);
   const tableRef = useRef<HTMLDivElement>(null);
   const [isLoading, setIsLoading] = useState(true);
   // Local trigger to force re-fetch after edits (independent of global state timing)
   const [refetchTrigger, setRefetchTrigger] = useState(0);

   // Editing or duplicating one operation in the entry dialog (TGLA-271, TGLA-273)
   const [editingId, setEditingId] = useState<string | null>(null);
   const [duplicateOf, setDuplicateOf] = useState<ManualEntryInput | null>(null);
   const today = new Date().toISOString().slice(0, 10);

   /** Opens the form prefilled with an operation, dated today; one the form cannot express opens in edit mode */
   const duplicate = (id: string) => {
      const input = getEditableOperation(id)?.input;
      if (input) setDuplicateOf({ ...input, date: today });
      else setEditingId(id);
   };

   const typeLabel = (type: Transaction['type']): string => t(`transactions:filters.${TYPE_LABELS[type]}`);
   /** An amount in the operation's currency, or a dash when the journal does not know it */
   const money = (tx: Transaction, value: number): string => (tx.unpriced ? '—' : formatCurrency(value, tx.currency, locale));

   const showPage = (next: number): void => {
      setChosenPage({ filterKey, page: next });
      tableRef.current?.scrollIntoView({ block: 'start' });
   };

   // Derive unique values for dropdowns (still from global list is fine, or hardcode)
   const sources = useMemo(() => ['All', ...Array.from(new Set(globalTransactions.map(t => t.source).filter(Boolean)))], [globalTransactions]);
   const currencies = useMemo(() => ['All', ...Array.from(new Set(globalTransactions.map(t => t.currency).filter(Boolean)))], [globalTransactions]);

   // Filter Logic via Service
   useEffect(() => {
      const fetchTransactions = async () => {
         setIsLoading(true);
         try {
            const result = await transactionService.getTransactions({
               searchQuery,
               dateRange,
               assetClass,
               side,
               source,
               currency,
               includeBankOperations: showBankOperations
            });
            setFilteredTransactions(result);
         } catch (error) {
            console.error("Failed to fetch transactions", error);
         } finally {
            setIsLoading(false);
         }
      };

      const debounce = setTimeout(fetchTransactions, 300); // Debounce search
      return () => clearTimeout(debounce);

   }, [searchQuery, dateRange, assetClass, side, source, currency, showBankOperations, globalTransactions, refetchTrigger]); // Re-run if filters, global data, or manual trigger changes

   const cardStyle = "rounded-xl bg-card border border-subtle";

   return (
      <div className="space-y-6">
         <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-subtle">
            <h1 className="text-3xl font-bold text-primary">{t('transactions:title')}</h1>
            <Link to="/import">
               <Button className="flex items-center gap-2 bg-primary text-on-primary hover:bg-primary/90">
                  <Download size={16} />
                  {t('transactions:importButton')}
               </Button>
            </Link>
         </div>

         {/* Advanced Filters Bar */}
         <div className={`${cardStyle} p-4 space-y-4`}>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
               {/* Date Range */}
               <div className="space-y-1">
                  <label htmlFor="tx-filter-date-range" className="text-xs text-secondary font-medium ml-1">{t('transactions:filters.dateRange')}</label>
                  <select
                     id="tx-filter-date-range"
                     value={dateRange}
                     onChange={(e) => setDateRange(e.target.value)}
                     className="w-full bg-subtle border border-subtle text-primary text-xs rounded-lg focus:ring-primary focus:border-primary p-2"
                  >
                     <option value="All">{t('transactions:filters.all')}</option>
                     <option value="Last 30 Days">{t('transactions:filters.last30Days')}</option>
                     <option value="Last 90 Days">{t('transactions:filters.last90Days')}</option>
                     <option value="YTD">{t('transactions:filters.ytd')}</option>
                  </select>
               </div>

               {/* Asset Class */}
               <div className="space-y-1">
                  <label htmlFor="tx-filter-class" className="text-xs text-secondary font-medium ml-1">{t('transactions:filters.class')}</label>
                  <select
                     id="tx-filter-class"
                     value={assetClass}
                     onChange={(e) => setAssetClass(e.target.value)}
                     className="w-full bg-subtle border border-subtle text-primary text-xs rounded-lg focus:ring-primary focus:border-primary p-2"
                  >
                      <option value="All">{t('transactions:filters.all')}</option>
                      {ASSET_CLASSES_CONFIG.map(ac => (
                         <option key={ac.id} value={ac.id}>
                            {t(`portfolio:categories.${ac.i18nKey}`, { defaultValue: ac.id })}
                         </option>
                      ))}
                  </select>
               </div>

               {/* Side */}
               <div className="space-y-1">
                  <label htmlFor="tx-filter-side" className="text-xs text-secondary font-medium ml-1">{t('transactions:filters.side')}</label>
                  <select
                     id="tx-filter-side"
                     value={side}
                     onChange={(e) => setSide(e.target.value)}
                     className="w-full bg-subtle border border-subtle text-primary text-xs rounded-lg focus:ring-primary focus:border-primary p-2"
                  >
                     <option value="All">{t('transactions:filters.all')}</option>
                     {TRANSACTION_TYPES.map(type => <option key={type} value={type}>{typeLabel(type)}</option>)}
                  </select>
               </div>

               {/* Source */}
               <div className="space-y-1">
                  <label htmlFor="tx-filter-source" className="text-xs text-secondary font-medium ml-1">{t('transactions:filters.source')}</label>
                  <select
                     id="tx-filter-source"
                     value={source}
                     onChange={(e) => setSource(e.target.value)}
                     className="w-full bg-subtle border border-subtle text-primary text-xs rounded-lg focus:ring-primary focus:border-primary p-2"
                  >
                     {sources.map(s => (
                        <option key={s} value={s}>
                           {s === 'All' ? t('transactions:filters.allSources') : s}
                        </option>
                     ))}
                  </select>
               </div>

               {/* Currency */}
               <div className="space-y-1">
                  <label htmlFor="tx-filter-currency" className="text-xs text-secondary font-medium ml-1">{t('transactions:filters.currency')}</label>
                  <select
                     id="tx-filter-currency"
                     value={currency}
                     onChange={(e) => setCurrency(e.target.value)}
                     className="w-full bg-subtle border border-subtle text-primary text-xs rounded-lg focus:ring-primary focus:border-primary p-2"
                  >
                     {currencies.map(c => (
                        <option key={c} value={c}>
                           {c === 'All' ? t('transactions:filters.allCurrencies') : c}
                        </option>
                     ))}
                  </select>
               </div>

               {/* Reconciliation */}
               <div className="space-y-1">
                  <label htmlFor="tx-filter-status" className="text-xs text-secondary font-medium ml-1">{t('transactions:filters.status')}</label>
                  <select id="tx-filter-status" className="w-full bg-subtle border border-subtle text-tertiary text-xs rounded-lg focus:ring-primary focus:border-primary p-2" disabled>
                     <option>{t('transactions:filters.statusAll')}</option>
                     <option>{t('transactions:filters.statusCompleted')}</option>
                     <option>{t('transactions:filters.statusPending')}</option>
                  </select>
               </div>
            </div>

            {/* Bank operations live in the cash flow (Epic E52) */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
               <label className="flex items-center gap-2 text-secondary cursor-pointer">
                  <input
                     type="checkbox"
                     checked={showBankOperations}
                     onChange={(e) => setShowBankOperations(e.target.checked)}
                     className="rounded-sm border-subtle bg-subtle text-primary focus:ring-primary focus:border-primary"
                  />
                  {t('transactions:filters.showBankOperations')}
               </label>
               <Link to="/cashflow/operations" className="font-semibold text-brand hover:underline">{t('transactions:filters.openCashflow')}</Link>
            </div>

            {/* Search Bar */}
            <div className="relative mt-3">
               <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-tertiary" size={16} />
               <input
                  type="text"
                  aria-label={t('transactions:filters.search')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('transactions:filters.search')}
                  className="bg-subtle border border-subtle text-primary text-sm rounded-lg focus:ring-primary focus:border-primary block w-full pl-10 p-2.5 placeholder-tertiary"
               />
            </div>
         </div>

         {/* Data Table */}
         <div ref={tableRef} className={`${cardStyle} overflow-hidden scroll-mt-4`}>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('transactions:title')}>
               <table className="w-full text-sm text-left text-secondary">
                  <thead className="text-xs text-tertiary bg-subtle border-b border-subtle">
                     <tr>
                        <th scope="col" className="px-4 py-3 font-medium">{t('transactions:table.dateUtc')}</th>
                        <th scope="col" className="px-4 py-3 font-medium">{t('transactions:table.source')}</th>
                        <th scope="col" className="px-4 py-3 font-medium">{t('transactions:table.action')}</th>
                        <th scope="col" className="px-4 py-3 font-medium">{t('transactions:table.instrument')}</th>
                        <th scope="col" className="px-4 py-3 font-medium">{t('transactions:table.symbol')}</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right">{t('transactions:table.qty')}</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right">{t('transactions:table.price')}</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right">{t('transactions:table.gross')}</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right">{t('transactions:table.fee')}</th>
                        <th scope="col" className="px-4 py-3 font-medium">{t('transactions:table.feeCurrency')}</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right">{t('transactions:table.actions')}</th>
                     </tr>
                  </thead>
                  <tbody className="divide-y divide-subtle">
                     {isLoading ? (
                        <SkeletonTableRows columns={11} label={t('transactions:loading')} />
                     ) : pageTransactions.map((tx, idx) => {
                         const isStandardTicker = /^[A-Za-z0-9.-]+$/.test(tx.symbol.trim());
                         const isUntracked = tx.assetClass !== 'Cash' && (!isStandardTicker || tx.symbol.startsWith('UNTRACKED') || tx.symbol.includes('MANUAL'));

                         return (
                            <tr
                               key={tx.id}
                               className="hover:bg-subtle transition-colors animate-row-in"
                               style={{ animationDelay: `${staggerDelayMs(idx)}ms`, animationFillMode: 'both' }}
                            >
                               <td className="px-4 py-3 whitespace-nowrap">{tx.date}</td>
                               <td className="px-4 py-3">{tx.source}</td>
                               <td className="px-4 py-3">
                                  <span className={`px-2 py-1 rounded text-xs font-semibold ${tx.type === 'Buy' ? 'bg-positive-subtle text-positive border border-positive/20' :
                                     tx.type === 'Sell' ? 'bg-negative-subtle text-negative border border-negative/20' :
                                        'bg-subtle text-primary border border-subtle'
                                     }`}>
                                     {typeLabel(tx.type)}
                                  </span>
                               </td>
                               <td className="px-4 py-3 text-primary font-medium">
                                  <div className="flex items-center gap-2">
                                     <span className="truncate">{tx.instrument}</span>
                                     {isUntracked && (
                                        <div 
                                           className="inline-flex items-center gap-1 bg-warning-subtle text-warning text-xs font-semibold px-2 py-0.5 rounded-full border border-warning/20 whitespace-nowrap shrink-0"
                                           title={t('transactions:untrackedTooltip')}
                                        >
                                           <AlertTriangle size={14} className="shrink-0" />
                                           <span className="whitespace-nowrap">{t('transactions:untrackedBadge')}</span>
                                        </div>
                                     )}
                                  </div>
                               </td>
                               <td className="px-4 py-3 font-mono text-xs">{tx.symbol}</td>
                               <td className="px-4 py-3 text-right font-mono">{tx.amount.toLocaleString(locale, { maximumFractionDigits: 8 })}</td>
                               <td className="px-4 py-3 text-right font-mono">{money(tx, tx.price)}</td>
                               <td className="px-4 py-3 text-right font-mono text-primary">{money(tx, tx.total)}</td>
                               <td className="px-4 py-3 text-right font-mono text-tertiary">{formatCurrency(tx.fees, tx.currency, locale)}</td>
                               <td className="px-4 py-3 font-mono">{tx.currency}</td>
                               <td className="px-4 py-3 text-right">
                                  <div className="inline-flex items-center gap-1">
                                     <button
                                        type="button"
                                        onClick={() => duplicate(tx.id)}
                                        className="p-1.5 rounded-lg text-tertiary hover:text-primary hover:bg-subtle transition-colors"
                                        title={t('transactions:operationDialog.duplicateAction')}
                                        aria-label={t('transactions:operationDialog.duplicateAction')}
                                     >
                                        <Copy size={16} />
                                     </button>
                                     <button
                                        type="button"
                                        onClick={() => setEditingId(tx.id)}
                                        className="p-1.5 rounded-lg text-tertiary hover:text-primary hover:bg-subtle transition-colors"
                                        title={t('common:buttons.edit')}
                                        aria-label={t('common:buttons.edit')}
                                     >
                                        <Edit2 size={16} />
                                     </button>
                                  </div>
                               </td>
                            </tr>
                         );
                      })}
                  </tbody>
               </table>
            </div>
            {!isLoading && filteredTransactions.length === 0 && (
               <div className="p-8 text-center text-tertiary">
                  {t('transactions:noResults')}
               </div>
            )}
            {!isLoading && filteredTransactions.length > 0 && pageCount === 1 && (
               <div className="px-6 py-4 border-t border-subtle text-xs text-tertiary">
                  {t('transactions:summary.showing')} {filteredTransactions.length} {t('transactions:summary.transactions')}
               </div>
            )}
            {!isLoading && (
               <Pager
                  page={page}
                  pageCount={pageCount}
                  range={t('transactions:pagination.range', { from: pageStart + 1, to: pageStart + pageTransactions.length, total: filteredTransactions.length })}
                  previousLabel={t('transactions:pagination.previous')}
                  nextLabel={t('transactions:pagination.next')}
                  onChange={showPage}
                  className="border-t border-subtle px-6 py-4"
               />
            )}
         </div>

         {editingId && (
            <ManualEntryDialog
               mode="edit"
               operationId={editingId}
               onClose={() => setEditingId(null)}
               onChanged={() => setRefetchTrigger(prev => prev + 1)}
            />
         )}
         {duplicateOf && (
            <ManualEntryDialog
               mode="duplicate"
               initial={duplicateOf}
               onClose={() => setDuplicateOf(null)}
               onChanged={() => setRefetchTrigger(prev => prev + 1)}
            />
         )}
      </div>
   );
};

export default Transactions;