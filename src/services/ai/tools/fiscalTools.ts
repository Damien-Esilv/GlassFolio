/**
 * Tax tools (Epic E55 — TGLA-366) for the in-app assistant and MCP clients. They read the report the tax pages show, in
 * the user's tax country and in the language of the interface, and never compute anything of their own.
 *
 * A point to check is never waved away: `list_tax_anomalies` names, for each one, the tools that complete the data, and
 * the point goes once the data is right. Every tool that changes something waits for the user's approval.
 */
import i18n from 'i18next';
import type { TextGroup } from '../../../config/textGroups';
import type { FiscalConfidence, FiscalProfile } from '../../../types/types.backend';
import type { AIExecutionContext, AIToolDefinition } from '../types';
import { db } from '../../db';
import { userRepository } from '../../repositories';
import { reportText, type ReportText, type ReportTranslate } from '../../tax/export/reportText';
import { round2, TAX_SECTION_IDS, type AnomalySeverity, type FormBox, type TaxFigure, type TaxLine, type TaxReport, type TaxSectionId } from '../../tax/engine/report';
import { changeFiscalProfile } from '../../tax/fiscalProfileStore';
import { getJurisdiction, isJurisdictionId, listAvailableJurisdictions, type JurisdictionId } from '../../tax/jurisdictions';
import { getRegistryInfo, resolveRegistryEntry } from '../../tax/registry/loadRegistry';
import { listParams } from '../../tax/registry/schema';
import { setManualPrices } from '../../tax/collect/historicalPrices';
import { taxReportService } from '../../tax/taxReportService';

export interface ToolFailure {
  success: false;
  error: string;
  supportedYears?: string[];
  supported?: string[];
}

export const PROFILE_MISSING: ToolFailure = Object.freeze({ success: false, error: 'profile_missing' }) as ToolFailure;
export const TAX_YEAR_HELP = 'Tax year: "2025" in France (calendar year), "2025-26" in the United Kingdom (6 April to 5 April)';
/** What the tax tools answer with, and their approval cards */
export const TAX_TEXTS: readonly TextGroup[] = ['tax', 'cashflow'];
const LAST_YEAR_DEFAULT = `${TAX_YEAR_HELP}. Defaults to the last complete year, the one to declare.`;
const NO_PROFILE_HELP = 'Fails with profile_missing when the user has not chosen a tax country: ask which one, then use set_tax_jurisdiction.';
const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
/** Operations listed under one point to check; the count says how many there are */
const MAX_ANOMALY_OPERATIONS = 25;

const today = (): string => new Date().toISOString().slice(0, 10);

export const userFiscalProfile = async (): Promise<FiscalProfile | undefined> => (await userRepository.getUser().catch(() => null))?.preferences?.fiscalProfile;

export function translator(context?: AIExecutionContext): { t: ReportTranslate; language: string } {
  const language = context?.language ?? (i18n.language?.startsWith('fr') ? 'fr' : 'en');
  const fixed = i18n.getFixedT(language);
  return { t: (key, params) => String(fixed(key, params ?? {})), language };
}

interface LoadedReport {
  success: true;
  report: TaxReport;
  profile: FiscalProfile | undefined;
  t: ReportTranslate;
  text: ReportText;
}

/** The report of a year of the user's country, or why there is none. */
async function loadReport(taxYear: string | undefined, context?: AIExecutionContext, fallback: 'complete' | 'current' = 'complete'): Promise<LoadedReport | ToolFailure> {
  const profile = await userFiscalProfile();
  const resolved = taxReportService.resolveProfile(profile);
  if (!resolved) return PROFILE_MISSING;
  const supportedYears = taxReportService.supportedTaxYears(profile);
  const running = getJurisdiction(resolved.jurisdiction).taxYear.containing(today());
  const year = taxYear || (fallback === 'current' && supportedYears.includes(running) ? running : taxReportService.defaultTaxYear(profile)) || '';
  if (!supportedYears.includes(year)) return { success: false, error: 'unknown_tax_year', supportedYears };
  const report = await taxReportService.getTaxReport(year, profile);
  const { t, language } = translator(context);
  return { success: true, report, profile, t, text: reportText(t, language, report.currency) };
}

interface LabelledAmount { label: string; amount: number }

const figuresOf = (figures: readonly TaxFigure[], { t, text }: LoadedReport): LabelledAmount[] =>
  figures.map(({ key, amount, params }) => ({ label: t(`tax:report.figures.${key}`, text.params(params)), amount }));

const page = (limit: number | undefined, offset: number | undefined): { limit: number; offset: number } => ({
  limit: Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(limit)) || PAGE_SIZE)),
  offset: Math.max(0, Math.floor(Number(offset)) || 0),
});

/** Where the next page starts, when there is one */
const nextPage = (total: number, { limit, offset }: { limit: number; offset: number }): { nextOffset?: number } => (offset + limit < total ? { nextOffset: offset + limit } : {});

const SEVERITIES: readonly AnomalySeverity[] = ['blocking', 'warning', 'info'];

const countBySeverity = (report: TaxReport): Record<AnomalySeverity, number> =>
  Object.fromEntries(SEVERITIES.map(severity => [severity, report.anomalies.filter(anomaly => anomaly.severity === severity).length])) as Record<AnomalySeverity, number>;

interface TaxSummaryResult {
  success: true;
  jurisdiction: JurisdictionId;
  taxYear: string;
  currency: string;
  gains: number;
  losses: number;
  net: number;
  taxableIncome: number;
  /** Tax of the year on investments, social contributions included; never the tax on salaries */
  estimatedTax: number;
  calculation: LabelledAmount[];
  explanation: string[];
  pointsToCheck: Record<AnomalySeverity, number>;
  disclaimer: string;
}

const summaryOf = (loaded: LoadedReport): TaxSummaryResult => {
  const { report, t, text } = loaded;
  return {
    success: true,
    jurisdiction: report.jurisdiction,
    taxYear: report.taxYear,
    currency: report.currency,
    ...report.headline,
    calculation: figuresOf(report.summary.figures, loaded),
    explanation: report.summary.steps.map(text.step),
    pointsToCheck: countBySeverity(report),
    disclaimer: t(`tax:report.disclaimer.${report.jurisdiction}`),
  };
};

const TAX_YEAR_PARAM = { type: 'string', description: LAST_YEAR_DEFAULT };

export const getTaxSummaryTool: AIToolDefinition<{ taxYear?: string }, TaxSummaryResult | ToolFailure> = {
  name: 'get_tax_summary',
  texts: ['tax'],
  description:
    `Tax of a year on the user's investments, in their tax country (France or United Kingdom): gains, losses, taxable income, estimated tax, how it is reached (losses used, allowances, flat tax against the progressive scale in France) and how many points are left to check. The tax on salaries is not counted. When pointsToCheck.blocking is above 0 the figures are incomplete: say so and call list_tax_anomalies. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: { taxYear: TAX_YEAR_PARAM } },
  execute: async (params, context) => {
    const loaded = await loadReport(params?.taxYear, context);
    return loaded.success ? summaryOf(loaded) : loaded;
  },
};

interface TaxReportResult extends TaxSummaryResult {
  period: { start: string; end: string };
  sections: Array<{ id: TaxSectionId; title: string; figures: LabelledAmount[]; lineCount: number; notes: string[] }>;
  forms: Array<{ formId: string; title: string; officialUrl?: string; boxCount: number; rowCount: number }>;
  anomalies: Array<{ key: string; severity: AnomalySeverity; title: string }>;
  dataQuality: TaxReport['dataQuality'];
  lossesCarriedForward: TaxReport['carryforwards'];
  missingPriceCount: number;
  /** The official rates used: those of an earlier year when `carriedOver` */
  rates: { taxYear: string; carriedOver: boolean; revision: number; lastVerifiedAt: string };
}

const formsOf = ({ report, t }: LoadedReport): TaxReportResult['forms'] =>
  report.forms.map(form => ({
    formId: form.formId,
    title: t(`tax:report.forms.${form.formId}`),
    ...(form.officialUrl ? { officialUrl: form.officialUrl } : {}),
    boxCount: form.boxes.length,
    rowCount: form.rows?.length ?? 0,
  }));

export const computeTaxReportTool: AIToolDefinition<{ taxYear?: string }, TaxReportResult | ToolFailure> = {
  name: 'compute_tax_report',
  texts: ['tax'],
  description:
    `The whole tax report of a year in the user's tax country: the summary of get_tax_summary, then each part (securities, crypto, income, tax wrappers, precious metals and objects, property) with its figures and number of lines, the official forms to fill, the points to check, how sure each line is, the losses left for later years and the vintage of the official rates used. Read the lines with list_tax_disposals, a form with get_tax_form_sheet. Read-only. ${NO_PROFILE_HELP}`,
  parameters: { type: 'object', properties: { taxYear: TAX_YEAR_PARAM } },
  execute: async (params, context) => {
    const loaded = await loadReport(params?.taxYear, context);
    if (!loaded.success) return loaded;
    const { report, t, text } = loaded;
    return {
      ...summaryOf(loaded),
      period: report.period,
      sections: report.sections.map(section => ({
        id: section.id,
        title: t(`tax:report.sections.${section.id}.title`),
        figures: figuresOf(section.figures, loaded),
        lineCount: section.lines.length,
        notes: section.notes.map(note => t(`tax:report.notes.${note.key}`, text.params(note.params))),
      })),
      forms: formsOf(loaded),
      anomalies: report.anomalies.map(anomaly => ({ key: anomaly.key, severity: anomaly.severity, title: text.anomaly(anomaly).title })),
      dataQuality: report.dataQuality,
      lossesCarriedForward: report.carryforwards,
      missingPriceCount: report.missingPrices?.length ?? 0,
      rates: { taxYear: report.registry.entryTaxYear, carriedOver: report.registry.carriedOver, revision: report.registry.revision, lastVerifiedAt: report.registry.lastVerifiedAt },
    };
  },
};

const LINE_KINDS = ['disposal', 'income', 'withdrawal', 'exempt', 'all'] as const;

interface ReportLine extends Pick<TaxLine, 'date' | 'symbol' | 'name' | 'kind' | 'quantity' | 'proceeds' | 'cost' | 'fees' | 'result' | 'tax' | 'legalRef'> {
  section: TaxSectionId;
  confidence: FiscalConfidence;
  calculation: string[];
  missing: string[];
  note?: string;
  /** Ids for update_transaction and list_transactions */
  transactionIds: string[];
}

const lineOf = (section: TaxSectionId, line: TaxLine, { t, text }: LoadedReport): ReportLine => ({
  section,
  date: line.date,
  symbol: line.symbol,
  name: line.name,
  kind: line.kind,
  ...(line.quantity !== undefined ? { quantity: line.quantity } : {}),
  proceeds: line.proceeds,
  cost: line.cost,
  fees: line.fees,
  result: line.result,
  ...(line.tax !== undefined ? { tax: line.tax } : {}),
  confidence: line.confidence,
  calculation: line.steps.map(text.step),
  missing: line.missing.map(key => t(`tax:report.missing.${key}`)),
  ...(line.noteKey ? { note: t(`tax:report.lineNotes.${line.noteKey}`) } : {}),
  ...(line.legalRef ? { legalRef: line.legalRef } : {}),
  transactionIds: line.transactionIds.slice(0, MAX_ANOMALY_OPERATIONS),
});

export const listTaxDisposalsTool: AIToolDefinition<
  { taxYear?: string; section?: string; kind?: string; symbol?: string; limit?: number; offset?: number },
  { success: true; taxYear: string; currency: string; total: number; lines: ReportLine[]; nextOffset?: number } | ToolFailure
> = {
  name: 'list_tax_disposals',
  texts: ['tax'],
  description:
    `List the taxable events of a year one by one, as the tax report counts them: date, asset, sale price, allowable cost, fees, gain or loss, how it was calculated (moving average or portfolio method in France, same day / 30 days / Section 104 pool in the United Kingdom), how sure it is and what is missing. Lists disposals by default; kind gives income, withdrawals from a wrapper, exempt lines or all. Paged: call again with nextOffset for the rest. Read-only. ${NO_PROFILE_HELP}`,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      section: { type: 'string', enum: [...TAX_SECTION_IDS], description: 'Only this part of the report' },
      kind: { type: 'string', enum: [...LINE_KINDS], description: 'Kind of line, disposal by default' },
      symbol: { type: 'string', description: 'Only this asset, by its symbol' },
      limit: { type: 'number', description: `Lines per page, ${PAGE_SIZE} by default, ${MAX_PAGE_SIZE} at most` },
      offset: { type: 'number', description: 'First line of the page, 0 by default' },
    },
  },
  execute: async (params, context) => {
    const loaded = await loadReport(params?.taxYear, context);
    if (!loaded.success) return loaded;
    const kind = params?.kind || 'disposal';
    const symbol = params?.symbol?.trim().toUpperCase();
    const found = loaded.report.sections
      .filter(section => !params?.section || section.id === params.section)
      .flatMap(section => section.lines.map(line => ({ section: section.id, line })))
      .filter(({ line }) => (kind === 'all' || line.kind === kind) && (!symbol || line.symbol.toUpperCase() === symbol));
    const asked = page(params?.limit, params?.offset);
    return {
      success: true,
      taxYear: loaded.report.taxYear,
      currency: loaded.report.currency,
      total: found.length,
      lines: found.slice(asked.offset, asked.offset + asked.limit).map(({ section, line }) => lineOf(section, line, loaded)),
      ...nextPage(found.length, asked),
    };
  },
};

interface SheetBox {
  box: string;
  label: string;
  /** An amount or a count to copy, or a text (a date, a box to tick, something only the user knows) */
  value: number | string;
  confidence: FiscalConfidence;
  calculation: string[];
}

const boxOf = (box: FormBox, { t, text }: LoadedReport): SheetBox => ({
  box: box.boxId,
  label: t(box.labelKey),
  value: box.kind === 'text' ? text.box(box) : box.amount,
  confidence: box.confidence,
  calculation: box.steps.map(text.step),
});

export const getTaxFormSheetTool: AIToolDefinition<
  { taxYear?: string; formId?: string; limit?: number; offset?: number },
  | { success: true; taxYear: string; currency: string; forms: TaxReportResult['forms'] }
  | { success: true; taxYear: string; currency: string; formId: string; title: string; officialUrl?: string; boxes: SheetBox[]; rows: Array<{ title: string; boxes: SheetBox[] }>; totalRows: number; nextOffset?: number; notes: string[] }
  | ToolFailure
> = {
  name: 'get_tax_form_sheet',
  texts: ['tax'],
  description:
    `What to write in an official tax form of the user's country, box by box: number, label, value, how it was reached and how sure it is, then the repeated blocks (one per sale on the French 2086, one per account abroad on the 3916), paged. Without formId, lists the forms the year needs. The user copies the values themselves: nothing is sent to a tax authority. Read-only. ${NO_PROFILE_HELP}`,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      formId: { type: 'string', description: 'Form number, for example "2042", "2074", "2086", "3916" (France), "SA108" (United Kingdom)' },
      limit: { type: 'number', description: `Repeated blocks per page, ${PAGE_SIZE} by default, ${MAX_PAGE_SIZE} at most` },
      offset: { type: 'number', description: 'First repeated block of the page, 0 by default' },
    },
  },
  execute: async (params, context) => {
    const loaded = await loadReport(params?.taxYear, context);
    if (!loaded.success) return loaded;
    const { report, t, text } = loaded;
    const base = { success: true as const, taxYear: report.taxYear, currency: report.currency };
    const asked = params?.formId?.trim().toUpperCase();
    if (!asked) return { ...base, forms: formsOf(loaded) };
    const form = report.forms.find(({ formId }) => formId.toUpperCase() === asked);
    if (!form) return { success: false, error: 'unknown_form', supported: report.forms.map(({ formId }) => formId) };
    const rows = form.rows ?? [];
    const range = page(params?.limit, params?.offset);
    return {
      ...base,
      formId: form.formId,
      title: t(`tax:report.forms.${form.formId}`),
      ...(form.officialUrl ? { officialUrl: form.officialUrl } : {}),
      boxes: form.boxes.map(box => boxOf(box, loaded)),
      rows: rows.slice(range.offset, range.offset + range.limit).map((row, index) => ({
        title: row.title ?? t('tax:report.formRow', { index: range.offset + index + 1 }),
        boxes: row.boxes.map(box => boxOf(box, loaded)),
      })),
      totalRows: rows.length,
      ...nextPage(rows.length, range),
      notes: (form.notes ?? []).map(note => t(`tax:report.notes.${note.key}`, text.params(note.params))),
    };
  },
};

/** For each point to check, the tools that complete the data behind it. Empty: something to know, nothing to change. */
export const ANOMALY_TOOLS: Readonly<Record<string, readonly string[]>> = {
  acquisitionCostUnknown: ['update_transaction'],
  cryptoCostAssumed: ['update_transaction'],
  cryptoCostUnknown: ['set_tax_prices', 'update_transaction'],
  cryptoHistoryIncomplete: ['update_transaction', 'import_transactions'],
  cryptoPortfolioApproximated: ['set_tax_prices'],
  cryptoPortfolioIncomplete: ['set_tax_prices', 'import_transactions'],
  cryptoPriceMissing: ['set_tax_prices'],
  cryptoSalePriceAssumed: ['update_transaction'],
  disposalExceedsHoldings: ['import_transactions', 'record_transaction'],
  earnedIncomeEstimated: ['set_earned_income'],
  earnedIncomeMissing: ['set_earned_income'],
  exchangeExceedsHoldings: ['import_transactions', 'record_transaction'],
  foreignAccountIncomplete: ['set_account_details', 'set_institution_details'],
  fxRateEstimated: [],
  fxRateMissing: [],
  institutionCountryMissing: ['set_institution_country'],
  movableDetailsMissing: ['update_instrument'],
  studentAgeUnknown: ['set_household'],
  studentTooOld: ['set_earned_income'],
  trainingLimitShared: [],
  peaOpenDateMissing: ['set_account_details'],
  peaValuationApproximated: [],
  ratesCarriedOver: ['set_tax_rate'],
  taxClassUnknown: ['update_instrument'],
  ukForeignWrapper: ['set_account_wrapper'],
  ukNetworkFeesUnpriced: [],
  ukPlacementNeutral: [],
  ukPropertyDisposal: [],
  ukWithdrawalUnmatched: ['add_watch_only_wallet', 'update_transaction'],
  withdrawalUnmatched: ['add_watch_only_wallet', 'update_transaction'],
};

interface AnomalyResult {
  key: string;
  severity: AnomalySeverity;
  title: string;
  explanation: string;
  fixWith: readonly string[];
  operationCount: number;
  operations: Array<{ id: string; date: string; type: string; symbol?: string; quantity?: string; accountId: string }>;
}

export const listTaxAnomaliesTool: AIToolDefinition<
  { taxYear?: string; severity?: string },
  { success: true; taxYear: string; anomalies: AnomalyResult[]; missingPrices: Array<{ symbol: string; day: string; currency: string }> } | ToolFailure
> = {
  name: 'list_tax_anomalies',
  texts: ['tax'],
  description:
    `List what makes the tax report of a year incomplete or estimated, the most serious first (blocking: the tax is wrong until it is settled; warning: part of it is an estimate; info: good to know), with the operations concerned, the market prices no source gives, and fixWith, the tools that complete the data. A point cannot be dismissed: it goes once the data is right. Never invent a price, a date or a cost: ask the user. Read-only. ${NO_PROFILE_HELP}`,
  parameters: {
    type: 'object',
    properties: {
      taxYear: TAX_YEAR_PARAM,
      severity: { type: 'string', enum: [...SEVERITIES], description: 'Only the points of this severity' },
    },
  },
  execute: async (params, context) => {
    const loaded = await loadReport(params?.taxYear, context);
    if (!loaded.success) return loaded;
    const { report, text } = loaded;
    const anomalies = report.anomalies
      .filter(anomaly => !params?.severity || anomaly.severity === params.severity)
      .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
    const asked = new Set(anomalies.flatMap(anomaly => anomaly.transactionIds));
    const operations = new Map(db.getUnifiedTransactions().filter(({ id }) => asked.has(id)).map(tx => [tx.id, tx]));
    return {
      success: true,
      taxYear: report.taxYear,
      anomalies: anomalies.map(anomaly => {
        const { title, text: explanation } = text.anomaly(anomaly);
        const concerned = anomaly.transactionIds.flatMap(id => operations.get(id) ?? []);
        return {
          key: anomaly.key,
          severity: anomaly.severity,
          title,
          explanation,
          fixWith: ANOMALY_TOOLS[anomaly.key] ?? [],
          operationCount: concerned.length,
          operations: concerned.slice(0, MAX_ANOMALY_OPERATIONS).map(tx => ({
            id: tx.id,
            date: tx.transactionDate.slice(0, 10),
            type: tx.type,
            ...(tx.assetSymbol ? { symbol: tx.assetSymbol } : {}),
            ...(tx.quantity !== undefined ? { quantity: tx.quantity } : {}),
            accountId: tx.accountId,
          })),
        };
      }),
      missingPrices: (report.missingPrices ?? []).map(({ symbol, day }) => ({ symbol, day, currency: report.currency })),
    };
  },
};

interface RegistryRate { path: string; kind: string; value: unknown; unit?: string; sourceId: string }

export const getTaxRegistryInfoTool: AIToolDefinition<
  { jurisdiction?: string; taxYear?: string; search?: string },
  | { success: true; jurisdiction: JurisdictionId; taxYear: string; ratesOfYear: string; carriedOver: boolean; revision: number; status: string; currency: string; lastVerifiedAt: string; rates: RegistryRate[]; sources: Array<{ id: string; name: string; url: string; reference: string; lastVerifiedAt: string }> }
  | ToolFailure
> = {
  name: 'get_tax_registry_info',
  texts: ['tax'],
  description:
    'The official tax rates, thresholds, allowances and brackets GlassFolio uses for a year (France or United Kingdom), each with its official source, and when they were last checked. Rates are fractions (0.128 is 12.8 %), amounts are in the currency of the country. carriedOver means the year is not published yet and the rates of ratesOfYear are used. Values corrected since this version of the app, by an official source or by the user, are included (get_tax_rate_status says which). Quote these figures instead of remembering them. Read-only; works before a tax country is chosen when jurisdiction is given.',
  parameters: {
    type: 'object',
    properties: {
      jurisdiction: { type: 'string', enum: listAvailableJurisdictions().map(({ id }) => id), description: 'Country, the user\'s own by default' },
      taxYear: TAX_YEAR_PARAM,
      search: { type: 'string', description: 'Only the rates whose path contains this text, for example "pfu", "dividend", "capitalGains"' },
    },
  },
  execute: async params => {
    const profile = params?.jurisdiction ? { jurisdiction: params.jurisdiction } as FiscalProfile : await userFiscalProfile();
    if (params?.jurisdiction && !isJurisdictionId(params.jurisdiction)) return { success: false, error: 'unknown_jurisdiction', supported: listAvailableJurisdictions().map(({ id }) => id) };
    const jurisdiction = taxReportService.resolveProfile(profile)?.jurisdiction;
    if (!jurisdiction) return PROFILE_MISSING;
    const supportedYears = taxReportService.supportedTaxYears(profile);
    const taxYear = params?.taxYear || taxReportService.defaultTaxYear(profile) || '';
    const info = getRegistryInfo(jurisdiction, taxYear);
    const entry = resolveRegistryEntry(jurisdiction, taxYear)?.entry;
    if (!info || !entry || !supportedYears.includes(taxYear)) return { success: false, error: 'unknown_tax_year', supportedYears };
    const search = params?.search?.trim().toLowerCase() ?? '';
    const rates = listParams(entry.params)
      .filter(({ path }) => path.toLowerCase().includes(search))
      .map(({ path, param }): RegistryRate => ({
        path,
        kind: param.kind,
        value: param.kind === 'ratio' ? `${param.numerator}/${param.denominator}` : param.kind === 'period' ? { from: param.start, to: param.end ?? null, inForce: !param.pending } : param.value,
        ...('unit' in param && param.unit ? { unit: param.unit } : {}),
        sourceId: param.sourceId,
      }));
    const used = new Set(rates.map(rate => rate.sourceId));
    return {
      success: true,
      jurisdiction,
      taxYear,
      ratesOfYear: info.entryTaxYear,
      carriedOver: info.carriedOver,
      revision: info.revision,
      status: info.status,
      currency: getJurisdiction(jurisdiction).currency,
      lastVerifiedAt: info.lastVerifiedAt,
      rates,
      sources: info.sources.filter(source => used.has(source.id))
        .map(source => ({ id: source.id, name: source.sourceName, url: source.sourceUrl, reference: source.officialReference, lastVerifiedAt: source.lastVerifiedAt })),
    };
  },
};

export const simulateTaxImpactTool: AIToolDefinition<
  { grossGain: number; assetType?: 'stock' | 'crypto'; taxYear?: string; saleAmount?: number; saleDate?: string },
  | { success: true; jurisdiction: JurisdictionId; taxYear: string; currency: string; grossGain: number; taxableGain: number; estimatedTax: number; netGainAfterTax: number; effectiveRate: number; detail: Record<string, number | string | boolean>; pointsToCheck: Record<AnomalySeverity, number>; disclaimer: string }
  | ToolFailure
> = {
  name: 'simulate_tax_impact',
  texts: ['tax'],
  description:
    `What one more capital gain would cost this year, on top of the user's own report: losses still to use, allowance left and tax band are theirs. France: flat tax or progressive scale as chosen in the profile (taxWithOtherOption compares when the income of the year is known), yearly threshold of crypto sales. United Kingdom: annual exempt amount, basic and higher rates. For an asset sold outside any tax wrapper (no PEA, no ISA). An estimate, not advice. Read-only. ${NO_PROFILE_HELP}`,
  parameters: {
    type: 'object',
    properties: {
      grossGain: { type: 'number', description: 'Gain before tax, in the currency of the tax country (EUR in France, GBP in the United Kingdom)' },
      assetType: { type: 'string', enum: ['stock', 'crypto'], description: 'stock (shares, funds, bonds) by default' },
      taxYear: { type: 'string', description: `${TAX_YEAR_HELP}. Defaults to the year in progress.` },
      saleAmount: { type: 'number', description: 'Amount of the sale, optional: the French crypto threshold depends on it' },
      saleDate: { type: 'string', description: 'Day of the sale (YYYY-MM-DD), optional: UK rates changed during 2024-25' },
    },
    required: ['grossGain'],
  },
  execute: async (params, context) => {
    const grossGain = Number(params?.grossGain);
    if (!Number.isFinite(grossGain) || grossGain <= 0) return (await userFiscalProfile()) ? { success: false, error: 'invalid_gain' } : PROFILE_MISSING;
    const loaded = await loadReport(params.taxYear, context, 'current');
    if (!loaded.success) return loaded;
    const { report, profile, t } = loaded;
    const date = params.saleDate;
    if (date && (date < report.period.start || date > report.period.end)) return { success: false, error: 'sale_date_outside_year' };
    const resolved = taxReportService.resolveProfile(profile)!;
    const simulate = getJurisdiction(resolved.jurisdiction).simulateGain as (report: TaxReport, profile: object, request: object) => ReturnType<ReturnType<typeof getJurisdiction>['simulateGain']>;
    const { tax, taxableGain, detail } = simulate(report, taxReportService.profileOf(profile, report.taxYear) ?? resolved.profile, {
      gain: grossGain,
      asset: params.assetType === 'crypto' ? 'crypto' : 'securities',
      ...(Number(params.saleAmount) > 0 ? { proceeds: Number(params.saleAmount) } : {}),
      ...(date ? { date } : {}),
    });
    return {
      success: true,
      jurisdiction: report.jurisdiction,
      taxYear: report.taxYear,
      currency: report.currency,
      grossGain,
      taxableGain,
      estimatedTax: tax,
      netGainAfterTax: round2(grossGain - tax),
      effectiveRate: Math.round((tax / grossGain) * 10_000) / 10_000,
      detail,
      pointsToCheck: countBySeverity(report),
      disclaimer: t(`tax:report.disclaimer.${report.jurisdiction}`),
    };
  },
};

export const setTaxJurisdictionTool: AIToolDefinition<
  { jurisdiction: string; subdivisionId?: string },
  { success: true; jurisdiction: JurisdictionId; subdivisionId: string | null } | ToolFailure
> = {
  name: 'set_tax_jurisdiction',
  texts: ['tax'],
  description:
    'Choose the country the user pays tax in: it decides the rules, the tax year, the currency and the forms of every tax page. subdivisionId is the department in France ("75", it sets the online deadline) or the nation in the United Kingdom (england, wales, northern_ireland, scotland). The answers already given for each country are kept. Requires explicit human confirmation. Never guess it from the language or the currency: ask the user.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      jurisdiction: { type: 'string', enum: listAvailableJurisdictions().map(({ id }) => id), description: 'FR for France, UK for the United Kingdom' },
      subdivisionId: { type: 'string', description: 'Department code (France) or nation (United Kingdom), optional' },
    },
    required: ['jurisdiction'],
  },
  execute: async params => {
    const available = listAvailableJurisdictions();
    const module = available.find(({ id }) => id === params?.jurisdiction);
    if (!module) return { success: false, error: 'unknown_jurisdiction', supported: available.map(({ id }) => id) };
    const subdivisions = module.subdivision?.options().map(({ id }) => id) ?? [];
    const asked = params.subdivisionId?.trim();
    if (asked && !subdivisions.includes(asked)) return { success: false, error: 'unknown_subdivision', supported: subdivisions };
    const saved = await changeFiscalProfile(current => ({
      ...current,
      jurisdiction: module.id,
      // A subdivision belongs to its country
      subdivisionId: asked || (current.jurisdiction === module.id ? current.subdivisionId : null),
    }));
    return saved ? { success: true, jurisdiction: module.id, subdivisionId: saved.subdivisionId } : { success: false, error: 'not_signed_in' };
  },
};

export const setTaxPricesTool: AIToolDefinition<
  { prices: Array<{ symbol: string; day: string; price: number }> },
  { success: true; saved: number; currency: string } | ToolFailure
> = {
  name: 'set_tax_prices',
  texts: ['tax'],
  description:
    'Enter the market price of a cryptoasset on a day no source quotes it, for the tax report: use the symbols and days of missingPrices in list_tax_anomalies. Prices are for one unit, in the currency of the tax country, and only answer when no market price exists; 0 removes one entered before. Requires explicit human confirmation. Never invent a price: it must come from the user or from a document they gave.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      prices: {
        type: 'array',
        description: 'Prices to enter',
        items: {
          type: 'object',
          description: 'One asset on one day',
          properties: {
            symbol: { type: 'string', description: 'Symbol of the asset, as list_tax_anomalies gives it' },
            day: { type: 'string', description: 'Day of the price, YYYY-MM-DD' },
            price: { type: 'number', description: 'Price of one unit that day, in the currency of the tax country' },
          },
          required: ['symbol', 'day', 'price'],
        },
      },
    },
    required: ['prices'],
  },
  execute: async params => {
    const resolved = taxReportService.resolveProfile(await userFiscalProfile());
    if (!resolved) return PROFILE_MISSING;
    const { currency } = getJurisdiction(resolved.jurisdiction);
    const prices = (Array.isArray(params?.prices) ? params.prices : []).map(({ symbol, day, price }) => ({ symbol: String(symbol ?? '').trim(), day: String(day ?? ''), price: Number(price), currency }));
    const valid = prices.length > 0 && prices.every(({ symbol, day, price }) => symbol && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && day <= today() && Number.isFinite(price) && price >= 0);
    if (!valid) return { success: false, error: 'invalid_price' };
    setManualPrices(prices);
    return { success: true, saved: prices.length, currency };
  },
};
