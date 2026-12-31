/**
 * Tax tools (Epic E55 — TGLA-366): the assistant and MCP clients read the same report as the tax pages, in the user's
 * country and language, and every change waits for approval.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, FiscalProfile, Instrument, UnifiedTransaction } from '../../../../../src/types/types.backend';

const stored = vi.hoisted(() => ({ user: null as { id: string; preferences: { fiscalProfile?: unknown } } | null }));
vi.mock('../../../../../src/services/repositories', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/repositories')>();
    return { ...actual, userRepository: { ...actual.userRepository, getUser: async () => stored.user, saveUser: async (user: typeof stored.user) => { stored.user = user; } } };
});
vi.mock('../../../../../src/services/tax/collect/historicalRates', () => ({ loadTaxRates: async () => ({ lookup: () => ({ rate: 1, estimated: false }), fetchMissing: async () => false, keep: () => undefined }) }));
const market = vi.hoisted(() => ({ prices: {} as Record<string, number> }));
vi.mock('../../../../../src/services/tax/collect/historicalPrices', async importOriginal => {
    const real = await importOriginal<typeof import('../../../../../src/services/tax/collect/historicalPrices')>();
    return { ...real, loadCryptoPrices: async (_requests: unknown, currency: string) => ({ priceAt: (symbol: string, day: string) => market.prices[`${symbol} ${day}`] ?? real.manualPriceOn(symbol, day, currency) }) };
});

import '../../../../../src/i18n';
import enTax from '../../../../../locales/en/tax.json';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../../src/services/ai/tools';
import { ANOMALY_TOOLS } from '../../../../../src/services/ai/tools/fiscalTools';
import { db } from '../../../../../src/services/db';
import { forgetDerived } from '../../../../../src/services/storage/derived';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { EARNED_INCOME_STORAGE_KEY } from '../../../../../src/services/tax/income/earnedIncomeService';

let seq = 0;
const row = (type: UnifiedTransaction['type'], symbol: string, date: string, quantity: number, price: number | null, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId: 'cto', instrumentId: symbol, batchId: 'b', rowHash: `h${seq}`, sourceOrigin: 'MANUAL', isSynthetic: false, isFiscal: true, sourceMode: 'history',
    transactionDate: `${date}T12:00:00Z`, type, rawType: type, rawLabel: '', assetSymbol: symbol, quantity: String(quantity), ...(price === null ? {} : { priceUnit: String(price) }),
    amountPrimary: String((price ?? 0) * quantity * (type === 'BUY' ? -1 : 1)), createdAt: '', updatedAt: '', version: 1, ...fields,
} as UnifiedTransaction);
const asset = (id: string, type: Instrument['type']): Instrument => ({ id, name: `${id} name`, type, marketIdentifier: { symbol: id }, denominationCurrency: 'EUR' } as Instrument);

const FR: FiscalProfile = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } } } as FiscalProfile;
const UK: FiscalProfile = { jurisdiction: 'UK', byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 } } } as FiscalProfile;

const useJournal = (...transactions: UnifiedTransaction[]): void => { vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue(transactions); };
const run = async <T = Record<string, unknown>>(name: string, params: Record<string, unknown> = {}, language: 'en' | 'fr' = 'en'): Promise<T> =>
    await aiToolRegistry.getTool(name)!.execute(params, { language }) as T;

describe('tax AI tools', () => {
    beforeEach(() => {
        aiToolRegistry.clear();
        registerAllStandardTools();
        seq = 0;
        market.prices = {};
        stored.user = { id: 'u', preferences: { fiscalProfile: FR } };
        appStorage.setItem(EARNED_INCOME_STORAGE_KEY, JSON.stringify({ version: 1, lines: [], actualExpenses: {}, legacyMigrated: true }));
        forgetDerived();
        vi.spyOn(db, 'getAccounts').mockReturnValue([{ id: 'cto', ownerId: 'u', instituteId: 'broker', name: 'Broker', type: 'investment', wrapperType: 'CTO', defaultCurrency: 'EUR' } as Account]);
        vi.spyOn(db, 'getInstitutes').mockReturnValue([{ id: 'broker', ownerId: 'u', name: 'Broker', type: 'broker', country: 'FR' } as never]);
        vi.spyOn(db, 'getInstruments').mockReturnValue([asset('ACME', 'stock'), asset('LOSS', 'stock'), asset('BTC', 'crypto')]);
        useJournal(
            row('BUY', 'ACME', '2025-01-10', 10, 100), row('SELL', 'ACME', '2025-03-10', 10, 150),
            row('BUY', 'LOSS', '2025-01-11', 10, 100), row('SELL', 'LOSS', '2025-04-10', 10, 90),
            row('INCOME', 'ACME', '2025-05-10', 0, null, { subType: 'DIVIDEND', amountPrimary: '80' }),
        );
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('asks for the country when none is chosen, instead of assuming one', async () => {
        stored.user = { id: 'u', preferences: {} };
        for (const name of ['get_tax_summary', 'compute_tax_report', 'list_tax_disposals', 'get_tax_form_sheet', 'list_tax_anomalies']) {
            expect(await run(name), name).toEqual({ success: false, error: 'profile_missing' });
        }
        expect(await run('simulate_tax_impact', { grossGain: 1000 })).toEqual({ success: false, error: 'profile_missing' });
    });

    it('refuses a year the country does not have, and gives those it has', async () => {
        const result = await run('get_tax_summary', { taxYear: '2025-26' });
        expect(result).toMatchObject({ success: false, error: 'unknown_tax_year' });
        expect(result.supportedYears).toContain('2025');
    });

    it('sums up the year in the words of the page', async () => {
        const result = await run<{ calculation: unknown[]; explanation: string[]; disclaimer: string }>('get_tax_summary', { taxYear: '2025' });
        // 500 gained, 100 lost: 400 × 31.4 %. The dividend of 2025 keeps the former social rate: 80 × 30 %
        expect(result).toMatchObject({ success: true, jurisdiction: 'FR', taxYear: '2025', currency: 'EUR', gains: 500, losses: 100, net: 400, taxableIncome: 80, estimatedTax: 149.6, pointsToCheck: { blocking: 0 } });
        expect(result.calculation).toContainEqual({ label: enTax.report.figures.estimatedTax, amount: 149.6 });
        expect(result.explanation.join(' ')).not.toMatch(/\{\{|tax:|report\./);
        expect(result.disclaimer).toBe(enTax.report.disclaimer.FR);
    });

    it('answers in the language of the interface', async () => {
        const result = await run<{ calculation: Array<{ label: string }> }>('get_tax_summary', { taxYear: '2025' }, 'fr');
        expect(result.calculation.map(line => line.label)).toContain('Impôt estimé');
    });

    it('gives the whole report by part, with the rates used, without listing every line', async () => {
        const report = await run<{ sections: Array<Record<string, unknown>>; forms: Array<Record<string, unknown>> }>('compute_tax_report', { taxYear: '2025' });
        expect(report).toMatchObject({ success: true, period: { start: '2025-01-01', end: '2025-12-31' }, rates: { taxYear: '2025', carriedOver: false }, dataQuality: { totalLines: 3 } });
        expect(report.sections.map(section => [section.id, section.lineCount])).toEqual([['securities', 2], ['income', 1]]);
        expect(report.sections[0]).not.toHaveProperty('lines');
        expect(report.forms).toContainEqual(expect.objectContaining({ formId: '2042', title: enTax.report.forms['2042'] }));
    });

    it('lists the lines of the report, filtered and by page', async () => {
        const all = await run<{ total: number; lines: Array<Record<string, unknown>> }>('list_tax_disposals', { taxYear: '2025' });
        expect(all.total).toBe(2);
        expect(all.lines[0]).toMatchObject({ section: 'securities', date: '2025-03-10', symbol: 'ACME', proceeds: 1500, cost: 1000, result: 500, confidence: 'determined' });
        expect((all.lines[0].calculation as string[]).join(' ')).not.toMatch(/\{\{|tax:/);
        expect(await run('list_tax_disposals', { taxYear: '2025', symbol: 'loss' })).toMatchObject({ total: 1, lines: [{ symbol: 'LOSS', result: -100 }] });
        expect(await run('list_tax_disposals', { taxYear: '2025', kind: 'income' })).toMatchObject({ total: 1, lines: [{ symbol: 'ACME', result: 80 }] });
        expect(await run('list_tax_disposals', { taxYear: '2025', kind: 'all', limit: 1, offset: 1 })).toMatchObject({ total: 3, lines: [{ symbol: 'LOSS' }], nextOffset: 2 });
    });

    it('gives a form box by box, or the forms there are', async () => {
        const forms = await run<{ forms: Array<{ formId: string }> }>('get_tax_form_sheet', { taxYear: '2025' });
        expect(forms.forms.map(form => form.formId)).toContain('2042');
        const sheet = await run<{ boxes: Array<{ box: string; label: string; value: unknown }> }>('get_tax_form_sheet', { taxYear: '2025', formId: '2042' });
        expect(sheet.boxes).toContainEqual(expect.objectContaining({ box: '3VG', value: 400 }));
        expect(sheet.boxes.every(box => !box.label.includes('tax:'))).toBe(true);
        expect(await run('get_tax_form_sheet', { taxYear: '2025', formId: '9999' })).toMatchObject({ success: false, error: 'unknown_form' });
    });

    it('says what to check, which operations are concerned and which tool settles it', async () => {
        seq = 0;
        useJournal(row('DEPOSIT', 'BTC', '2025-02-01', 1, null), row('SELL', 'BTC', '2025-06-01', 1, 50_000));
        const result = await run<{ anomalies: Array<{ key: string; severity: string; title: string; explanation: string; fixWith: string[]; operations: unknown[] }>; missingPrices: unknown[] }>('list_tax_anomalies', { taxYear: '2025' });
        const cost = result.anomalies.find(anomaly => anomaly.key === 'cryptoCostUnknown')!;
        expect(cost).toMatchObject({ severity: 'blocking', title: enTax.report.anomalies.cryptoCostUnknown.title, operations: [{ id: 't1', date: '2025-02-01', type: 'DEPOSIT', symbol: 'BTC', quantity: '1' }] });
        expect(cost.explanation).toContain('BTC');
        expect(cost.fixWith).toEqual(['set_tax_prices', 'update_transaction']);
        expect(result.missingPrices).toContainEqual({ symbol: 'BTC', day: '2025-02-01', currency: 'EUR' });
        // Blocking first
        expect(result.anomalies[0].severity).toBe('blocking');
    });

    it('knows, for every point to check of the app, the tools that settle it', () => {
        expect(Object.keys(ANOMALY_TOOLS).sort()).toEqual(Object.keys(enTax.report.anomalies).sort());
        for (const name of new Set(Object.values(ANOMALY_TOOLS).flat())) expect(aiToolRegistry.getTool(name), name).toBeDefined();
    });

    it('enters a missing price after approval, and the report uses it', async () => {
        expect(aiToolRegistry.getTool('set_tax_prices')!.requiresConfirmation).toBe(true);
        useJournal(row('DEPOSIT', 'BTC', '2025-02-01', 1, null), row('SELL', 'BTC', '2025-06-01', 1, 50_000));
        expect(await run('get_tax_summary', { taxYear: '2025' })).toMatchObject({ gains: 50_000, pointsToCheck: { blocking: 1 } });
        expect(await run('set_tax_prices', { prices: [{ symbol: 'BTC', day: '2025-02-01', price: 40_000 }] })).toEqual({ success: true, saved: 1, currency: 'EUR' });
        expect(await run('get_tax_summary', { taxYear: '2025' })).toMatchObject({ gains: 10_000, pointsToCheck: { blocking: 0 } });
        expect(await run('set_tax_prices', { prices: [{ symbol: 'BTC', day: '1 Feb', price: 3 }] })).toEqual({ success: false, error: 'invalid_price' });
        expect(await run('set_tax_prices', { prices: [{ symbol: 'BTC', day: '2025-02-01', price: -3 }] })).toEqual({ success: false, error: 'invalid_price' });
        expect(await run('set_tax_prices', { prices: [] })).toEqual({ success: false, error: 'invalid_price' });
    });

    it('shows the official rates of a year and where they come from', async () => {
        const info = await run<{ rates: Array<{ path: string; value: unknown; sourceId: string }>; sources: Array<{ id: string; url: string }> }>('get_tax_registry_info', { taxYear: '2025' });
        expect(info).toMatchObject({ success: true, jurisdiction: 'FR', taxYear: '2025', carriedOver: false });
        expect(info.rates).toContainEqual(expect.objectContaining({ path: 'pfu.incomeTax', kind: 'rate', value: 0.128 }));
        expect(info.sources.every(source => source.url.startsWith('https://'))).toBe(true);
        expect(await run('get_tax_registry_info', { jurisdiction: 'UK', taxYear: '2025-26', search: 'annualExemptAmount' })).toMatchObject({ jurisdiction: 'UK', rates: [{ path: 'capitalGains.annualExemptAmount', value: 3000 }] });
        // A rule with a date says from when, and whether it is in force
        expect(await run('get_tax_registry_info', { jurisdiction: 'UK', taxYear: '2026-27', search: 'pensionsCount' })).toMatchObject({ rates: [{ kind: 'period', value: { from: '2027-04-06', to: null, inForce: true } }] });
        // The rates are public: they can be read before a country is chosen
        stored.user = { id: 'u', preferences: {} };
        expect(await run('get_tax_registry_info', { jurisdiction: 'FR', taxYear: '2025' })).toMatchObject({ success: true });
        expect(await run('get_tax_registry_info')).toEqual({ success: false, error: 'profile_missing' });
    });

    it('simulates one more gain on top of the year, in the rules of the country', async () => {
        useJournal();
        expect(await run('simulate_tax_impact', { grossGain: 1000, taxYear: '2025' })).toMatchObject({ success: true, jurisdiction: 'FR', currency: 'EUR', taxYear: '2025', estimatedTax: 314, netGainAfterTax: 686, taxableGain: 1000, detail: { incomeTax: 128, socialContributions: 186 } });
        expect(await run('simulate_tax_impact', { grossGain: 1000, taxYear: '2024' })).toMatchObject({ estimatedTax: 300 });
        expect(await run('simulate_tax_impact', { grossGain: 100, assetType: 'crypto', saleAmount: 200, taxYear: '2025' })).toMatchObject({ estimatedTax: 0 });
        stored.user = { id: 'u', preferences: { fiscalProfile: UK } };
        expect(await run('simulate_tax_impact', { grossGain: 5000, taxYear: '2025-26' })).toMatchObject({ jurisdiction: 'UK', currency: 'GBP', estimatedTax: 360, detail: { annualExemptUsed: 3000 } });
        expect(await run('simulate_tax_impact', { grossGain: 0 })).toEqual({ success: false, error: 'invalid_gain' });
    });

    it('changes the tax country after approval, keeping the answers given for each country', async () => {
        expect(aiToolRegistry.getTool('set_tax_jurisdiction')!.requiresConfirmation).toBe(true);
        expect(await run('set_tax_jurisdiction', { jurisdiction: 'UK', subdivisionId: 'scotland' })).toEqual({ success: true, jurisdiction: 'UK', subdivisionId: 'scotland' });
        expect(stored.user!.preferences.fiscalProfile).toMatchObject({ jurisdiction: 'UK', subdivisionId: 'scotland', byJurisdiction: { FR: { fiscalShares: 1 } } });
        expect(await run('set_tax_jurisdiction', { jurisdiction: 'UK', subdivisionId: '75' })).toMatchObject({ success: false, error: 'unknown_subdivision' });
        expect(await run('set_tax_jurisdiction', { jurisdiction: 'US' })).toEqual({ success: false, error: 'unknown_jurisdiction', supported: ['FR', 'UK'] });
        // A subdivision belongs to its country
        expect(await run('set_tax_jurisdiction', { jurisdiction: 'FR' })).toEqual({ success: true, jurisdiction: 'FR', subdivisionId: null });
    });
});
