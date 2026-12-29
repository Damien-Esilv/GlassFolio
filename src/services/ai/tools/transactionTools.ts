import { AIToolDefinition } from '../types';
import { TRANSACTION_TYPES } from '../../../types';
import { transactionService } from '../../transactionService';
import { db } from '../../db';
import {
  ASSET_ENTRY_KINDS,
  ManualEntryError,
  ManualEntryInput,
  ManualEntryKind,
  TRADE_ENTRY_KINDS,
  isInUnits,
  recordManualEntry,
} from '../../import/manualEntryService';
import { deleteOperation, getEditableOperation, updateOperation } from '../../import/operationEditService';

type OperationType = 'Buy' | 'Sell' | 'Dividend' | 'Interest' | 'Fee' | 'Deposit' | 'Withdrawal';

const KIND_BY_TYPE: Record<OperationType, ManualEntryKind> = {
  Buy: 'buy',
  Sell: 'sell',
  Dividend: 'dividend',
  Interest: 'interest',
  Fee: 'fee',
  Deposit: 'deposit',
  Withdrawal: 'withdrawal',
};
const OPERATION_TYPES = Object.keys(KIND_BY_TYPE) as OperationType[];
const isOperationType = (value: unknown): value is OperationType => OPERATION_TYPES.includes(value as OperationType);

/** What the model reads when the entry path refuses an operation. */
function entryErrorMessage(error: ManualEntryError): string {
  switch (error) {
    case 'duplicate':
      return 'The same operation is already recorded on this account (same date, amount, asset and fees). Ask the user, then call again with allow_duplicate: true if it really happened twice.';
    case 'not_found':
      return 'No investment operation has this id. Use list_transactions to find it.';
    case 'not_editable':
      return 'This operation (a transfer, a split or an adjustment) cannot be edited, only deleted.';
    case 'missing_asset':
      return 'A buy, a sale or a dividend needs the asset symbol.';
    case 'account_not_found':
      return 'The account does not exist.';
    default:
      return `The operation was refused (${error}).`;
  }
}

const findAccountByName = (name: string) => {
  const named = name.trim().toLowerCase();
  return db.getAccounts().find(a => a.name.trim().toLowerCase() === named);
};

/** A finite number at least `min` (exclusive when strict), or an error naming the field. */
function checkNumber(value: unknown, field: string, strict: boolean): number | string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || (strict && number === 0)) {
    return `The ${field} must be ${strict ? 'a positive number' : 'zero or a positive number'}.`;
  }
  return number;
}

function checkDate(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date) || Number.isNaN(new Date(date).getTime())) return 'The date must be in YYYY-MM-DD format.';
  if (new Date(date).getTime() > Date.now() + 24 * 3600 * 1000) return 'The date cannot be in the future.';
  return null;
}

export const listTransactionsTool: AIToolDefinition<
  { symbol?: string; type?: string; limit?: number },
  Array<{
    id: string;
    date: string;
    type: string;
    instrument: string;
    symbol: string;
    amount: number;
    price: number | null;
    total: number | null;
    currency: string;
  }>
> = {
  name: 'list_transactions',
  description:
    'List recent financial transactions with optional filtering by asset ticker or operation type. An exchange of coins is a Sell and a Buy. A null price means nobody knows it, not that it is zero. Each id can be passed to update_transaction or delete_transaction.',
  parameters: {
    type: 'object',
    properties: {
      symbol: {
        type: 'string',
        description: 'Filter by asset ticker symbol, e.g. AAPL, BTC',
      },
      type: {
        type: 'string',
        enum: [...TRANSACTION_TYPES],
        description: 'Filter by transaction type',
      },
      limit: {
        type: 'number',
        description: 'Maximum number of transactions to return (default 10)',
      },
    },
  },
  execute: async (params) => {
    const all = await transactionService.getTransactions();
    let filtered = all;

    if (params.symbol) {
      const sym = params.symbol.toUpperCase();
      filtered = filtered.filter((t) => t.symbol.toUpperCase() === sym);
    }

    if (params.type) {
      filtered = filtered.filter((t) => t.type.toLowerCase() === params.type?.toLowerCase());
    }

    const limit = params.limit && params.limit > 0 ? params.limit : 10;
    return filtered.slice(0, limit).map((t) => ({
      id: t.id,
      date: t.date,
      type: t.type,
      instrument: t.instrument,
      symbol: t.symbol,
      amount: t.amount,
      price: t.unpriced ? null : t.price,
      total: t.unpriced ? null : t.total,
      currency: t.currency,
    }));
  },
};

export const recordTransactionTool: AIToolDefinition<
  {
    instrument?: string;
    symbol?: string;
    type: OperationType;
    amount: number;
    price?: number;
    currency?: string;
    date?: string;
    fees?: number;
    tax?: number;
    account?: string;
    allow_duplicate?: boolean;
  },
  { success: boolean; transactionId?: string; message?: string; error?: string }
> = {
  name: 'record_transaction',
  description:
    'Record a new operation on an investment account: Buy, Sell, Dividend, Interest, Fee, Deposit or Withdrawal. For Buy and Sell, amount is the quantity and price the unit price; for the others, amount is the cash amount. A dividend names its asset. A Deposit, Withdrawal, Fee or Interest made of an asset (coins received or sent, a network fee) names it with symbol: amount is then the quantity and price the unit price that day, left out when unknown. It is saved as its own import batch, so the user can undo it from the import history. Refuses an exact duplicate unless allow_duplicate is true. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      instrument: {
        type: 'string',
        description: 'Asset name, e.g. Apple Inc, Bitcoin',
      },
      symbol: {
        type: 'string',
        description: 'Asset ticker symbol, e.g. AAPL, BTC. Leave it out when money moves',
      },
      type: {
        type: 'string',
        enum: OPERATION_TYPES,
        description: 'Operation type',
      },
      amount: {
        type: 'number',
        description: 'Quantity when the operation is a trade or names an asset it moves, otherwise the cash amount',
      },
      price: {
        type: 'number',
        description: 'Unit price of the asset; never 0 or 1 to say that it is unknown',
      },
      currency: {
        type: 'string',
        description: 'Currency code, defaults to EUR',
      },
      date: {
        type: 'string',
        description: 'Date in YYYY-MM-DD format (defaults to current date)',
      },
      fees: {
        type: 'number',
        description: 'Transaction fees if any (defaults to 0)',
      },
      tax: {
        type: 'number',
        description: 'Tax withheld on a dividend, if any',
      },
      account: {
        type: 'string',
        description: 'Name of the account it belongs to (defaults to an account in that currency, else the first one)',
      },
      allow_duplicate: {
        type: 'boolean',
        description: 'Record it even if the same operation is already on the account (only after the user confirms it happened twice)',
      },
    },
    required: ['type', 'amount'],
  },
  execute: async (params, context) => {
    // The model may send anything: refuse it rather than record a negative or NaN trade
    if (!isOperationType(params.type)) {
      return { success: false, error: `Unknown operation type "${String(params.type)}".` };
    }
    const kind = KIND_BY_TYPE[params.type];
    const symbol = params.symbol?.trim().toUpperCase();
    const inUnits = isInUnits({ kind, symbol });
    const amount = checkNumber(params.amount, inUnits ? 'quantity' : 'amount', true);
    if (typeof amount === 'string') return { success: false, error: amount };
    const price = params.price === undefined && !TRADE_ENTRY_KINDS.has(kind) ? undefined : checkNumber(params.price, 'unit price', false);
    if (typeof price === 'string') return { success: false, error: price };
    const fees = checkNumber(params.fees ?? 0, 'fees', false);
    if (typeof fees === 'string') return { success: false, error: fees };
    const tax = checkNumber(params.tax ?? 0, 'tax', false);
    if (typeof tax === 'string') return { success: false, error: tax };
    if (ASSET_ENTRY_KINDS.has(kind) && !symbol) return { success: false, error: 'The asset symbol is required.' };
    const date = params.date || new Date().toISOString().split('T')[0];
    const dateError = checkDate(date);
    if (dateError) return { success: false, error: dateError };
    if (params.account && !findAccountByName(params.account)) {
      return { success: false, error: `No account is named "${params.account}".` };
    }

    const currency = (params.currency || context?.currency || 'EUR').toUpperCase();
    const accounts = db.getAccounts();
    const account = (params.account ? findAccountByName(params.account) : undefined)
      ?? accounts.find(a => a.defaultCurrency?.toUpperCase() === currency)
      ?? accounts[0];
    if (!account) return { success: false, error: 'No account exists yet: create one first.' };

    // Same path as the form of the Import page: its own batch, undone from the import history (TGLA-268)
    const result = await recordManualEntry(
      {
        accountId: account.id,
        kind,
        date,
        ...(inUnits || ASSET_ENTRY_KINDS.has(kind) ? { symbol, ...(params.instrument ? { name: params.instrument } : {}) } : {}),
        ...(inUnits ? { quantity: amount, ...(price !== undefined ? { price } : {}) } : { amount: Math.round(amount * (price || 1) * 100) / 100 }),
        ...(fees > 0 ? { fees } : {}),
        ...(kind === 'dividend' && tax > 0 ? { tax } : {}),
        currency,
      },
      { allowDuplicate: params.allow_duplicate === true }
    );
    if (result.success === false) return { success: false, error: entryErrorMessage(result.error) };

    return {
      success: true,
      transactionId: result.transactionId,
      message: `${params.type} of ${amount} ${inUnits ? symbol : currency} recorded on ${account.name}. It can be undone from the import history.`,
    };
  },
};

export const updateTransactionTool: AIToolDefinition<
  {
    transactionId: string;
    type?: OperationType;
    date?: string;
    symbol?: string;
    instrument?: string;
    quantity?: number;
    price?: number;
    cashAmount?: number;
    fees?: number;
    tax?: number;
    currency?: string;
    account?: string;
    label?: string;
    allow_duplicate?: boolean;
  },
  { success: boolean; transactionId?: string; message?: string; warning?: string; error?: string }
> = {
  name: 'update_transaction',
  description:
    'Correct one operation of an investment account (id from list_transactions): only the fields given change. Buy, Sell and any operation that moves an asset (coins received or sent) use quantity and price; Dividend and operations in money use cashAmount. Coins received whose price is unknown can be given one. A sale keeps its sign, fees count in the total, positions are recalculated. Transfers and adjustments cannot be edited, only deleted. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      transactionId: { type: 'string', description: 'Operation id from list_transactions' },
      type: { type: 'string', enum: OPERATION_TYPES, description: 'New operation type, if it was recorded with the wrong one' },
      date: { type: 'string', description: 'Date in YYYY-MM-DD format' },
      symbol: { type: 'string', description: 'Asset ticker symbol (Buy, Sell, Dividend, or the asset a Deposit, Withdrawal, Fee or Interest moves)' },
      instrument: { type: 'string', description: 'Asset name, used when the symbol names a new asset' },
      quantity: { type: 'number', description: 'Quantity of the asset' },
      price: { type: 'number', description: 'Unit price of the asset' },
      cashAmount: { type: 'number', description: 'Cash amount (Dividend, and Interest, Fee, Deposit, Withdrawal in money), or total value of the units of an asset, always positive' },
      fees: { type: 'number', description: 'Broker fees, 0 removes them' },
      tax: { type: 'number', description: 'Tax withheld on a dividend, 0 removes it' },
      currency: { type: 'string', description: 'Currency code of the price or amount' },
      account: { type: 'string', description: 'Name of the investment account to move the operation to' },
      label: { type: 'string', description: 'Free note shown as the operation label, empty removes it' },
      allow_duplicate: { type: 'boolean', description: 'Save it even if the same operation is already on the account (only after the user confirms it happened twice)' },
    },
    required: ['transactionId'],
  },
  execute: async (params) => {
    if (typeof params.transactionId !== 'string' || !params.transactionId.trim()) {
      return { success: false, error: 'The operation id is required.' };
    }
    const operation = getEditableOperation(params.transactionId);
    if (!operation) return { success: false, error: entryErrorMessage('not_found') };
    if (!operation.input) return { success: false, error: entryErrorMessage('not_editable') };
    if (params.type !== undefined && !isOperationType(params.type)) {
      return { success: false, error: `Unknown operation type "${String(params.type)}".` };
    }
    const kind = params.type ? KIND_BY_TYPE[params.type] : operation.input.kind;

    const numbers: Partial<Pick<ManualEntryInput, 'quantity' | 'price' | 'amount' | 'fees' | 'tax'>> = {};
    const fields: Array<[keyof typeof numbers, unknown, string, boolean]> = [
      ['quantity', params.quantity, 'quantity', true],
      ['price', params.price, 'unit price', false],
      ['amount', params.cashAmount, 'amount', true],
      ['fees', params.fees, 'fees', false],
      ['tax', params.tax, 'tax', false],
    ];
    for (const [key, value, label, strict] of fields) {
      if (value === undefined) continue;
      const checked = checkNumber(value, label, strict);
      if (typeof checked === 'string') return { success: false, error: checked };
      numbers[key] = checked;
    }
    if (params.date !== undefined) {
      const dateError = checkDate(params.date);
      if (dateError) return { success: false, error: dateError };
    }
    let accountId = operation.input.accountId;
    if (params.account !== undefined) {
      const account = findAccountByName(params.account);
      if (!account) return { success: false, error: `No account is named "${params.account}".` };
      accountId = account.id;
    }

    const symbol = params.symbol?.trim().toUpperCase();
    const input: ManualEntryInput = {
      ...operation.input,
      ...numbers,
      kind,
      accountId,
      ...(params.date !== undefined ? { date: params.date } : {}),
      // A new symbol is a new asset: the old ISIN and name no longer describe it
      ...(symbol ? { symbol, isin: undefined, name: params.instrument } : params.instrument ? { name: params.instrument } : {}),
      ...(params.currency ? { currency: params.currency.trim().toUpperCase() } : {}),
      ...(params.label !== undefined ? { label: params.label } : {}),
    };
    // The total value of units is a unit price
    if (isInUnits(input) && numbers.amount !== undefined && numbers.price === undefined && input.quantity) input.price = numbers.amount / input.quantity;
    const result = await updateOperation(params.transactionId, input, { allowDuplicate: params.allow_duplicate === true });
    if (result.success === false) return { success: false, error: entryErrorMessage(result.error) };
    return {
      success: true,
      transactionId: result.transactionId,
      message: 'Operation updated; positions were recalculated.',
      ...(result.warnings.length > 0 ? { warning: result.warnings.map(item => item.message).join(' ') } : {}),
    };
  },
};

export const deleteTransactionTool: AIToolDefinition<
  { transactionId: string },
  { success: boolean; message?: string; error?: string }
> = {
  name: 'delete_transaction',
  description:
    'Delete one operation of an investment account (id from list_transactions). It cannot be undone; positions are recalculated. An operation that came from a bank or broker sync is remembered, so the next sync does not bring it back. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      transactionId: { type: 'string', description: 'Operation id from list_transactions' },
    },
    required: ['transactionId'],
  },
  execute: async (params) => {
    if (typeof params.transactionId !== 'string' || !params.transactionId.trim()) {
      return { success: false, error: 'The operation id is required.' };
    }
    const result = await deleteOperation(params.transactionId);
    if (result.success === false) {
      return { success: false, error: result.error === 'not_found' ? entryErrorMessage('not_found') : 'The operation could not be deleted.' };
    }
    return {
      success: true,
      message: [
        'Operation deleted; positions were recalculated.',
        result.remembered ? 'It came from a sync and will not be brought back.' : '',
      ].filter(Boolean).join(' '),
    };
  },
};
