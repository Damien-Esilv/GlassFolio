/**
 * Editing and deleting one investment operation of the journal (Epic E35, TGLA-270 and TGLA-271).
 *
 * An edit rebuilds the row through the manual entry path, so it gets the signs, total, row hash and
 * checks of an entry, then replaces it in place: its id, batch, origin and provider id stay. A delete
 * removes the row atomically; a synced one is remembered so the next sync does not bring it back, and a
 * batch left empty is marked undone. Positions are recalculated after both.
 */

import type { CashflowTombstone } from '../../types/cashflow';
import type { FieldError, UnifiedTransaction } from '../../types/types.backend';
import { db, delay } from '../db';
import { transactionManager } from '../core/transactionManager';
import { portfolioService } from '../portfolioService';
import { withPositionRates } from './positionRates';
import { resolveQuantity } from '../portfolio/positionLedger';
import { clearStagedInstruments, commitStagedInstruments, removeInstruments, resolveInstrumentId } from './instrumentDrafts';
import {
    ASSET_ENTRY_KINDS,
    ManualEntryCheck,
    ManualEntryError,
    ManualEntryInput,
    ManualEntryKind,
    ManualEntryPreview,
    TRADE_ENTRY_KINDS,
    buildEntry,
    checkOf,
    isInUnits,
    isStoredInUnits,
} from './manualEntryService';

export type OperationEditError = ManualEntryError;

/** A stored operation as the entry form shows it. */
export interface EditableOperation {
    id: string;
    accountId: string;
    batchId: string;
    /** Form values; null when the form cannot express this operation (a transfer, an adjustment): it can only be deleted */
    input: ManualEntryInput | null;
    /** Came from a bank or broker sync: a delete is remembered so the sync does not bring it back */
    synced: boolean;
}

export type OperationUpdateResult =
    | ({ success: true; transactionId: string; batchId: string } & ManualEntryCheck)
    | { success: false; error: OperationEditError; errors?: FieldError[] };

export type OperationDeleteResult =
    | { success: true; batchEmptied: boolean; remembered: boolean }
    | { success: false; error: 'not_found' | 'commit_failed' };

export interface UpdateOperationOptions {
    /** Save even if the same operation is already recorded on the account */
    allowDuplicate?: boolean;
}

const findRow = (id: string): UnifiedTransaction | undefined => db.getUnifiedTransactions().find(row => row.id === id);

const isSynced = (row: UnifiedTransaction): boolean => row.sourceOrigin === 'API' || Boolean(row.externalId);

/** The entry kind of a stored operation, or null when the form cannot express it. */
export function kindOfOperation(row: UnifiedTransaction): ManualEntryKind | null {
    if (row.isSynthetic) return null;
    switch (row.type) {
        case 'BUY': return 'buy';
        case 'SELL': return 'sell';
        case 'DEPOSIT': return 'deposit';
        case 'WITHDRAW': return 'withdrawal';
        case 'EXPENSE': return 'fee';
        case 'INCOME': {
            if (row.subType === 'DIVIDEND') return 'dividend';
            if (row.subType === 'INTEREST') return 'interest';
            if (row.subType) return null;
            const instrument = row.instrumentId ? db.getInstrumentById(row.instrumentId) : undefined;
            return instrument && instrument.type !== 'cash' ? 'dividend' : 'interest';
        }
        default: return null;
    }
}

const positiveOf = (raw: string | undefined): number | undefined => {
    const value = Math.abs(parseFloat(raw ?? ''));
    return Number.isFinite(value) && value > 0 ? value : undefined;
};

/** Form values of a stored operation: the inverse of the manual entry path. */
function inputOf(row: UnifiedTransaction, kind: ManualEntryKind): ManualEntryInput {
    const instrument = row.instrumentId ? db.getInstrumentById(row.instrumentId) : undefined;
    const account = db.getAccountById(row.accountId);
    const currency = (row.originalCurrency || account?.defaultCurrency || instrument?.denominationCurrency || 'EUR').toUpperCase();
    const inUnits = isStoredInUnits(row, kind);
    const quantity = Math.abs(resolveQuantity(row));
    const gross = Math.abs(parseFloat(row.amountPrimary || '0'));
    const unitPrice = row.priceUnit !== undefined && row.priceUnit !== '' ? Math.abs(parseFloat(row.priceUnit)) : undefined;
    const price = unitPrice !== undefined && Number.isFinite(unitPrice) ? unitPrice : quantity > 0 ? gross / quantity : 0;
    // A trade has a price; units received or sent may have none anybody knows
    const unpriced = unitPrice === undefined && gross === 0 && !TRADE_ENTRY_KINDS.has(kind);
    const concernsAsset = inUnits || ASSET_ENTRY_KINDS.has(kind);
    const symbol = concernsAsset ? (instrument?.marketIdentifier.symbol || row.assetSymbol || '').toUpperCase() : undefined;
    const name = concernsAsset ? instrument?.name : undefined;
    const label = row.label && row.label !== symbol && row.label !== name ? row.label : undefined;
    // A deposit or withdrawal moves its quantity of currency units when the amount was not kept
    const amount = gross > 0 ? gross : quantity * (unitPrice ?? 1);
    return {
        accountId: row.accountId,
        kind,
        date: row.transactionDate.slice(0, 10),
        ...(symbol ? { symbol } : {}),
        ...(name ? { name } : {}),
        ...(inUnits ? { quantity, ...(unpriced ? {} : { price }) } : { amount }),
        ...(positiveOf(row.feeAmount) ? { fees: positiveOf(row.feeAmount) } : {}),
        ...(kind === 'dividend' && positiveOf(row.taxAmount) ? { tax: positiveOf(row.taxAmount) } : {}),
        currency,
        ...(label ? { label } : {}),
    };
}

/** A stored operation with the values the entry form edits. */
export function getEditableOperation(id: string): EditableOperation | null {
    const row = findRow(id);
    if (!row) return null;
    const kind = kindOfOperation(row);
    return {
        id: row.id,
        accountId: row.accountId,
        batchId: row.batchId,
        input: kind ? inputOf(row, kind) : null,
        synced: isSynced(row),
    };
}

/** Whether an edit keeps the asset and the day of the operation: only then does the value found for that day hold. */
const sameDayAndAsset = (row: UnifiedTransaction, input: ManualEntryInput): boolean =>
    row.transactionDate.slice(0, 10) === input.date.slice(0, 10) && inputOf(row, input.kind).symbol === input.symbol?.trim().toUpperCase();

/** Checks an edit without saving it: errors, duplicate (other than itself), oversell warning, total. */
export async function previewOperationUpdate(id: string, input: ManualEntryInput): Promise<ManualEntryPreview> {
    await delay(50);
    const row = findRow(id);
    if (!row) return { success: false, error: 'not_found' };
    const built = await buildEntry(input, { replacing: row });
    if (built.ok === false) return { success: false, error: built.error, ...(built.errors ? { errors: built.errors } : {}) };
    const check = checkOf(built.entry);
    const dayPrice = row.metadata?.assumedUnitCost;
    const shown = typeof dayPrice === 'number' && check.total === null && sameDayAndAsset(row, input);
    return { success: true, ...check, ...(shown ? { dayPrice } : {}) };
}

const sameNumber = (a: string | undefined, b: string | undefined): boolean => (parseFloat(a ?? '0') || 0) === (parseFloat(b ?? '0') || 0);

/** Replaces a stored operation with its edited version, in one atomic write. */
export async function updateOperation(id: string, input: ManualEntryInput, options: UpdateOperationOptions = {}): Promise<OperationUpdateResult> {
    await delay(100);
    const original = findRow(id);
    if (!original) return { success: false, error: 'not_found' };
    const originalKind = kindOfOperation(original);
    if (!originalKind) return { success: false, error: 'not_editable' };

    const built = await buildEntry(input, { replacing: original });
    if (built.ok === false) return { success: false, error: built.error, ...(built.errors ? { errors: built.errors } : {}) };
    const check = checkOf(built.entry);
    if (check.duplicate && !options.allowDuplicate) return { success: false, error: 'duplicate' };

    const { parsed, rowHash } = built.entry.staged;
    // Another kind, or money instead of units of an asset: what the source said of the operation no longer holds
    const kindChanged = originalKind !== input.kind || isStoredInUnits(original, originalKind) !== isInUnits(input);
    const manual = original.sourceOrigin === 'MANUAL';
    const { assumedUnitCost, inKind, positionRate: _positionRate, cashRate: _cashRate, ...kept } = original.metadata ?? {};
    const metadata = {
        ...kept,
        ...(assumedUnitCost !== undefined && sameDayAndAsset(original, input) ? { assumedUnitCost } : {}),
        ...(inKind !== undefined && !kindChanged ? { inKind } : {}),
        ...parsed.metadata,
    };
    const edited: UnifiedTransaction = {
        ...original,
        accountId: input.accountId,
        instrumentId: original.instrumentId,
        rowHash,
        transactionDate: parsed.transactionDate ?? original.transactionDate,
        type: parsed.type ?? original.type,
        subType: kindChanged ? parsed.subType : original.subType ?? parsed.subType,
        // An imported row keeps the bank's words for audit unless its kind changed
        rawType: manual || kindChanged ? parsed.rawType ?? original.rawType : original.rawType,
        label: parsed.label,
        rawLabel: manual ? parsed.rawLabel ?? original.rawLabel : original.rawLabel,
        amountPrimary: parsed.amountPrimary ?? original.amountPrimary,
        assetSymbol: parsed.assetSymbol ?? original.assetSymbol,
        assetIsin: parsed.assetIsin ?? (parsed.instrumentId === original.instrumentId ? original.assetIsin : undefined),
        // A blockchain counts more decimals than the form
        quantity: input.quantity !== undefined && input.quantity === Math.abs(parseFloat(original.quantity ?? '')) ? original.quantity : parsed.quantity,
        priceUnit: parsed.priceUnit,
        feeAmount: parsed.feeAmount,
        // A fee paid in another asset, an exchange rate or a bank balance no longer hold once the figures change
        feeAsset: sameNumber(parsed.feeAmount, original.feeAmount) ? original.feeAsset : undefined,
        taxAmount: parsed.taxAmount,
        originalCurrency: parsed.originalCurrency,
        fxRate: parsed.originalCurrency === original.originalCurrency ? original.fxRate : undefined,
        balanceAfter: parsed.amountPrimary === original.amountPrimary ? original.balanceAfter : undefined,
        metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
        updatedAt: new Date().toISOString(),
        version: (original.version || 1) + 1,
    };

    let addedInstrumentIds: string[] = [];
    try {
        // A new asset named by the edit stays a draft until now
        addedInstrumentIds = parsed.instrumentId ? commitStagedInstruments([parsed.instrumentId]) : [];
        edited.instrumentId = parsed.instrumentId ? resolveInstrumentId(parsed.instrumentId) : original.instrumentId;
        const [replacement] = await withPositionRates([edited]);
        transactionManager.begin();
        transactionManager.replaceTransaction(replacement);
        // The batch of a manual entry holds this row alone: it follows the row to its new account
        const alone = db.getUnifiedTransactions().filter(row => row.batchId === original.batchId).length === 1;
        if (alone && replacement.accountId !== original.accountId) {
            transactionManager.updateBatch(original.batchId, { accountId: replacement.accountId });
        }
        const result = transactionManager.commit();
        if (!result.success) {
            removeInstruments(addedInstrumentIds);
            return { success: false, error: 'commit_failed' };
        }
    } catch {
        transactionManager.rollback();
        removeInstruments(addedInstrumentIds);
        return { success: false, error: 'commit_failed' };
    }
    clearStagedInstruments();

    try {
        await portfolioService.recalculatePositions();
    } catch (error) {
        console.error('[operations] Position recalculation failed after an edit', error);
    }
    return { success: true, transactionId: id, batchId: original.batchId, ...check };
}

/** Deletes one stored operation. A synced one is remembered; a batch left empty is marked undone. */
export async function deleteOperation(id: string): Promise<OperationDeleteResult> {
    await delay(100);
    const row = findRow(id);
    if (!row) return { success: false, error: 'not_found' };
    const left = db.getUnifiedTransactions().filter(other => other.batchId === row.batchId && other.id !== id).length;
    const batch = db.getImportBatches().find(item => item.id === row.batchId);

    try {
        transactionManager.begin();
        transactionManager.deleteTransactions([id]);
        if (batch) {
            transactionManager.updateBatch(batch.id, left === 0 ? { status: 'rolled_back', transactionCount: 0 } : { transactionCount: left });
        }
        const result = transactionManager.commit();
        if (!result.success) return { success: false, error: 'commit_failed' };
    } catch {
        transactionManager.rollback();
        return { success: false, error: 'commit_failed' };
    }

    const remembered = isSynced(row);
    if (remembered) {
        const tombstone: CashflowTombstone = {
            id: `cft-${id}`,
            ownerId: row.ownerId,
            accountId: row.accountId,
            externalId: row.externalId,
            rowHash: row.rowHash || undefined,
            deletedAt: new Date().toISOString(),
        };
        db.saveCashflowTombstones([...db.getCashflowTombstones().filter(item => item.id !== tombstone.id), tombstone]);
    }
    const annotations = db.getCashflowAnnotations();
    if (annotations.some(annotation => annotation.transactionId === id)) {
        db.saveCashflowAnnotations(annotations.filter(annotation => annotation.transactionId !== id));
    }

    try {
        await portfolioService.recalculatePositions();
    } catch (error) {
        console.error('[operations] Position recalculation failed after a delete', error);
    }
    return { success: true, batchEmptied: left === 0 && Boolean(batch), remembered };
}

export const operationEditService = {
    get: getEditableOperation,
    preview: previewOperationUpdate,
    update: updateOperation,
    delete: deleteOperation,
};
