import { AIToolDefinition } from '../types';
import { instrumentService } from '../../instrumentService';
import { ValuationError, deleteValuation, getValuationPoints, latestValuation, recordValuation } from '../../portfolio/valuationHistory';
import { valuationModeOf } from '../../portfolio/valuationMode';
import type { Instrument, ValuationMode, ValuationOrigin } from '../../../types';

/** The asset named by an id or a symbol, for the valuation tools. */
async function findAsset(instrumentId?: string, symbol?: string): Promise<Instrument | undefined> {
  if (instrumentId) return instrumentService.getInstrumentById(instrumentId);
  if (symbol) return instrumentService.findInstrumentForPosition({ symbol });
  return undefined;
}

interface ValuationPointView {
  id: string;
  date: string;
  value: number;
  currency: string;
  origin: ValuationOrigin;
  note?: string;
}

export const listValuationHistoryTool: AIToolDefinition<
  { instrumentId?: string; symbol?: string },
  | { success: true; instrumentId: string; symbol: string; valuationMode: ValuationMode; currentValue?: ValuationPointView; points: ValuationPointView[] }
  | { success: false; message: string }
> = {
  name: 'list_valuation_history',
  description:
    'List the dated values of an asset that is not priced by the market (real estate, precious metal, collectible, vehicle, private equity, delisted share…): each point is the value of one unit at a date, entered by hand, estimated or confirmed. The latest point is the current value. Identify the asset with instrumentId (see list_instruments) or its symbol.',
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Id of the asset (from list_instruments)' },
      symbol: { type: 'string', description: 'Symbol of the asset, when the id is not known' },
    },
  },
  execute: async ({ instrumentId, symbol }) => {
    const asset = await findAsset(instrumentId, symbol);
    if (!asset) return { success: false, message: 'Asset not found: give a valid instrumentId or symbol.' };
    const points = getValuationPoints(asset.id).map(point => ({
      id: point.id,
      date: point.date,
      value: point.value,
      currency: point.currency,
      origin: point.origin,
      ...(point.note ? { note: point.note } : {}),
    }));
    const latest = latestValuation(getValuationPoints(asset.id));
    return {
      success: true,
      instrumentId: asset.id,
      symbol: asset.marketIdentifier.symbol,
      valuationMode: valuationModeOf(asset),
      ...(latest ? { currentValue: points.find(point => point.id === latest.id) } : {}),
      points,
    };
  },
};

interface RecordValuationParams {
  instrumentId?: string;
  symbol?: string;
  date?: string;
  value: number;
  currency?: string;
  note?: string;
}

export const recordValuationTool: AIToolDefinition<RecordValuationParams, { success: boolean; message: string; pointId?: string }> = {
  name: 'record_valuation',
  description:
    'Record the value of one unit of an asset not priced by the market at a date (today when no date is given), for example the estimated value of a flat or of a gold coin. A value already recorded on that date is replaced. The date cannot be in the future. Positions are valued with the latest value. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Id of the asset (from list_instruments)' },
      symbol: { type: 'string', description: 'Symbol of the asset, when the id is not known' },
      date: { type: 'string', description: 'Date of the value (YYYY-MM-DD); today when absent' },
      value: { type: 'number', description: 'Value of one unit, greater than zero' },
      currency: { type: 'string', description: 'ISO 4217 currency code; the asset currency when absent' },
      note: { type: 'string', description: 'Where the value comes from (appraisal, ad, notary…)' },
    },
    required: ['value'],
  },
  execute: async params => {
    const asset = await findAsset(params.instrumentId, params.symbol);
    if (!asset) return { success: false, message: 'Asset not found: give a valid instrumentId or symbol.' };
    try {
      const point = recordValuation({
        instrumentId: asset.id,
        date: params.date,
        value: Number(params.value),
        currency: params.currency,
        note: params.note,
      });
      const mode = valuationModeOf(asset);
      const used = mode === 'market' ? ' The asset is priced by the market: switch its valuation mode with update_instrument for this value to be used.' : '';
      return { success: true, pointId: point.id, message: `Value of ${asset.marketIdentifier.symbol} on ${point.date}: ${point.value} ${point.currency}.${used}` };
    } catch (err: unknown) {
      return { success: false, message: err instanceof ValuationError ? `Not saved: ${err.code}.` : 'The value could not be saved.' };
    }
  },
};

export const deleteValuationTool: AIToolDefinition<{ pointId: string }, { success: boolean; message: string }> = {
  name: 'delete_valuation',
  description:
    'Delete one dated value of an asset (its id comes from list_valuation_history). The asset is then valued with its previous value. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      pointId: { type: 'string', description: 'Id of the value to delete (from list_valuation_history)' },
    },
    required: ['pointId'],
  },
  execute: async ({ pointId }) => {
    try {
      const removed = deleteValuation(pointId);
      return { success: true, message: `Value of ${removed.date} deleted.` };
    } catch (err: unknown) {
      return { success: false, message: err instanceof ValuationError ? `Not deleted: ${err.code}.` : 'The value could not be deleted.' };
    }
  },
};
