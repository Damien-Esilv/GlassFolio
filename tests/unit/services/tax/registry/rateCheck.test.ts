/**
 * Rates checked by the app itself against the official sources (TGLA-393): what is applied, what is asked, what is
 * ignored, and what the user corrects. The sources are the recorded answers: no test touches the network.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve(), isRealUserVaultActive: () => true };
});

import { getRegistryInfo, resolveRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import { correctEntry, type RateChange } from '../../../../../src/services/tax/registry/rateCorrections';
import { taxRateService } from '../../../../../src/services/tax/registry/taxRateService';
import { business, preparedDeclaration, salary } from '../../../helpers/declarationContext';
import { OPENFISCA_PARAMETER_URL } from '../../../../../src/services/tax/registry/sources/openfisca.mjs';

const FIXTURES = join(process.cwd(), 'tests/fixtures/tax-registry');
const CRDS = 'prelevements_sociaux.contributions_sociales.crds';
const HALF_SHARE = 'impot_revenu.calcul_impot_revenu.plaf_qf.plafond_avantages_procures_par_demi_part.general';
const SCALE = 'impot_revenu.bareme_ir_depuis_1945.bareme';
const NOW = new Date('2026-12-24T10:00:00.000Z');
const DAY = 86_400_000;

type Json = Record<string, unknown>;
type Edit = (json: Json) => Json | 'down';

/** The recorded official answers, some of them edited, behind `fetch`. */
function sources(edits: Record<string, Edit> = {}) {
    return vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input);
        const [kind, id] = url.startsWith(OPENFISCA_PARAMETER_URL) ? ['openfisca', url.slice(OPENFISCA_PARAMETER_URL.length)] : ['govuk', url.split('/').at(-1)!];
        const trimmed = JSON.parse(readFileSync(join(FIXTURES, `${kind}--${id}.json`), 'utf8')) as Json;
        const edited = edits[id] ? edits[id](trimmed) : trimmed;
        if (edited === 'down') throw new TypeError('Failed to fetch');
        const { lastValueStillValidOn, body, parts, ...rest } = edited;
        return Response.json(kind === 'openfisca' ? { ...rest, metadata: { last_value_still_valid_on: lastValueStillValidOn } } : { ...rest, details: { body, parts } });
    });
}
const add = (dated: Json, field = 'values'): Edit => json => ({ ...json, [field]: { ...(json[field] as Json), ...dated } });
const crds = (year: string) => resolveRegistryEntry('FR', year)!.entry.params.socialContributions.crds;
const check = (edits: Record<string, Edit> = {}, now = NOW) => taxRateService.check('FR', { force: true, now, fetcher: sources(edits) });

beforeEach(() => localStorage.clear());

describe('the source written next to a corrected rate', () => {
    const named = (sourceUrl: string) => {
        const change: RateChange = { id: 'x', jurisdiction: 'FR', taxYear: '2026', path: 'socialContributions.crds', origin: 'official', state: 'applied', value: 0.006, previous: 0.005, sourceUrl, recordedAt: NOW.toISOString() };
        return correctEntry(resolveRegistryEntry('FR', '2026')!.entry, change)!.sources.at(-1)!;
    };

    it('says OpenFisca for its own address only, never for a site whose name ends the same way', () => {
        expect(named(`${OPENFISCA_PARAMETER_URL}${CRDS}`)).toMatchObject({ sourceName: 'OpenFisca France', retrievedVia: 'openfisca' });
        expect(named('https://fake-openfisca.org/latest/parameter/crds')).toMatchObject({ sourceName: 'fake-openfisca.org', retrievedVia: 'manual' });
    });
});

describe('checking the French rates', () => {
    it('changes nothing when the official sources say the same, even where they are late', async () => {
        const result = await check();
        expect(result).toMatchObject({ state: 'done', applied: 0, proposed: 0 });
        expect(taxRateService.changes('FR')).toEqual([]);
        // OpenFisca still has the amount of 2024: a good value is never replaced with an older one
        expect(resolveRegistryEntry('FR', '2025')!.entry.params.earnedIncome.salaryDeductionMinimum.value).toBe(509);
    });

    it('applies by itself a new rate of a year still provisional, with its source, and undoes it on request', async () => {
        expect(await check({ [CRDS]: add({ '2026-01-01': 0.006 }) })).toMatchObject({ applied: 1, proposed: 0 });
        expect(crds('2026').value).toBe(0.006);
        expect(crds('2025').value).toBe(0.005);
        const [change] = taxRateService.changes('FR');
        expect(change).toMatchObject({ taxYear: '2026', path: 'socialContributions.crds', state: 'applied', origin: 'official', previous: 0.005, value: 0.006, effectiveFrom: '2026-01-01' });
        const info = getRegistryInfo('FR', '2026')!;
        expect(info.corrections).toBe(1);
        expect(info.sources.find(source => source.id === crds('2026').sourceId)).toMatchObject({ retrievedVia: 'openfisca', sourceUrl: `${OPENFISCA_PARAMETER_URL}${CRDS}`, lastVerifiedAt: '2026-12-24' });

        await taxRateService.dismiss(change.id);
        expect(crds('2026').value).toBe(0.005);
        expect(getRegistryInfo('FR', '2026')!.corrections).toBeUndefined();
        // Undone for good: the same value does not come back at the next check
        expect(await check({ [CRDS]: add({ '2026-01-01': 0.006 }) })).toMatchObject({ applied: 0, proposed: 0 });
        expect(crds('2026').value).toBe(0.005);
        // Another value is a new question
        await check({ [CRDS]: add({ '2026-01-01': 0.0055 }) });
        expect(crds('2026').value).toBe(0.0055);
    });

    it('asks before changing a year already final', async () => {
        expect(await check({ [HALF_SHARE]: add({ '2025-06-01': 1820 }) })).toMatchObject({ proposed: expect.any(Number) });
        const read = () => resolveRegistryEntry('FR', '2025')!.entry.params.familyQuotient.halfShareCap.value;
        expect(read()).toBe(1807);
        const change = taxRateService.changes('FR').find(({ taxYear }) => taxYear === '2025')!;
        expect(change).toMatchObject({ state: 'proposed', previous: 1807, value: 1820 });
        await taxRateService.accept(change.id);
        expect(read()).toBe(1820);
    });

    it('asks when a value moves too much to be sure', async () => {
        await check({ [CRDS]: add({ '2026-01-01': 0.05 }) });
        expect(crds('2026').value).toBe(0.005);
        expect(taxRateService.changes('FR')).toMatchObject([{ state: 'proposed', value: 0.05 }]);
    });

    it.each([['a rate over 100 %', CRDS, { '2026-01-01': 6 }, 'values'], ['a negative rate', CRDS, { '2026-01-01': -0.005 }, 'values'], ['words', CRDS, { '2026-01-01': 'six' }, 'values'],
        ['a scale out of order', SCALE, { '2026-01-01': { 11600: 0.11, 29579: 0.05 } }, 'brackets']])('ignores %s', async (_what, id, dated, field) => {
        await check({ [id]: add(dated, field) });
        expect(taxRateService.changes('FR')).toEqual([]);
    });

    it('applies a new income tax scale', async () => {
        await check({ [SCALE]: add({ '2026-01-01': { 0: 0, 11700: 0.11, 29830: 0.3, 85300: 0.41, 183460: 0.45 } }, 'brackets') });
        expect(resolveRegistryEntry('FR', '2026')!.entry.params.incomeTax.brackets.value[1]).toEqual({ from: 11700, to: 29830, rate: 0.11 });
    });

    it('works out the return of 2026 with the rates of 2026 once they are published, a micro-business included (TGLA-413)', async () => {
        const taxOf = (): number | undefined => preparedDeclaration({ taxYear: '2026', income: [salary(30_000)], businesses: [business({ taxYear: '2026', amounts: { liberal: 10_000 } })] }).declaration.tax.total;
        const { incomeTax: { brackets } } = resolveRegistryEntry('FR', '2026')!.entry.params;
        // 27,000 of salary and 6,600 of profit, on the scale carried over from 2025
        expect(taxOf()).toBe(3_184);
        const published = { 0: 0, 12000: 0.11, 30500: 0.3, 87000: 0.41, 187000: 0.45 };
        await check({
            [SCALE]: add({ '2026-01-01': published }, 'brackets'),
            'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bnc.taux': add({ '2026-01-01': 0.3 }),
        });
        expect(taxRateService.changes('FR').map(({ path, state }) => [path, state]).sort()).toEqual([['incomeTax.brackets', 'applied'], ['microBusiness.liberalAllowance', 'applied']]);
        // The profit is now 7,000: 11 % from 12,000 to 30,500, 30 % above
        expect(taxOf()).toBe(3_085);
        // The year already declared keeps its own scale
        expect(resolveRegistryEntry('FR', '2025')!.entry.params.incomeTax.brackets.value).toEqual(brackets.value);
    });

    it('opens a year the app does not know yet with the official rates already published', async () => {
        const now = new Date('2027-03-01T10:00:00.000Z');
        await check({ [CRDS]: add({ '2027-01-01': 0.006 }) }, now);
        const next = resolveRegistryEntry('FR', '2027')!;
        expect(next).toMatchObject({ carriedOver: true, entry: { taxYear: '2026' } });
        expect(next.entry.params.socialContributions.crds.value).toBe(0.006);
        // An amount followed by date starts with the entry it is laid over
        await check({ 'impot_revenu.calcul_reductions_impots.dons.dons_coluche.plafond': add({ '2027-01-01': 2200 }) }, now);
        expect(resolveRegistryEntry('FR', '2027')!.entry.params.credits.donations.aidCap.value).toEqual([{ from: '2026-01-01', amount: 2200 }]);
        expect(resolveRegistryEntry('FR', '2026')!.entry.params.credits.donations.aidCap.value).toEqual([{ from: '2026-01-01', amount: 2000 }]);
        expect(crds('2026').value).toBe(0.005);
    });

    it('drops its own correction once the app brings the same value or a newer one', async () => {
        await check({ [CRDS]: add({ '2026-01-01': 0.006 }) });
        expect(taxRateService.changes('FR')).toHaveLength(1);
        await check();
        expect(taxRateService.changes('FR')).toEqual([]);
    });
});

describe('when a source does not answer', () => {
    it('keeps every rate and says so', async () => {
        await check({ [CRDS]: add({ '2026-01-01': 0.006 }) });
        const down = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
        expect(await taxRateService.check('FR', { force: true, now: NOW, fetcher: down as never })).toMatchObject({ state: 'unreachable' });
        expect(crds('2026').value).toBe(0.006);
        expect(taxRateService.status('FR')).toMatchObject({ checkedAt: NOW.toISOString(), reachable: false });
    });

    it('keeps a correction whose own source failed while the others answered', async () => {
        await check({ [CRDS]: add({ '2026-01-01': 0.006 }) });
        expect(await check({ [CRDS]: () => 'down' })).toMatchObject({ state: 'done', failed: 1 });
        expect(crds('2026').value).toBe(0.006);
    });
});

describe('how often', () => {
    const later = (days: number) => new Date(NOW.getTime() + days * DAY);

    it('checks by itself once a week, the next day after a failure, and never once turned off', async () => {
        const fetcher = sources();
        const auto = (now: Date) => taxRateService.check('FR', { now, fetcher });
        expect(await auto(NOW)).toMatchObject({ state: 'done' });
        expect(await auto(later(6))).toMatchObject({ state: 'recent' });
        expect(await auto(later(7))).toMatchObject({ state: 'done' });
        const down = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as never;
        expect(await taxRateService.check('FR', { now: later(14), fetcher: down })).toMatchObject({ state: 'unreachable' });
        expect(await auto(later(14.5))).toMatchObject({ state: 'recent' });
        expect(await auto(later(15))).toMatchObject({ state: 'done' });
        await taxRateService.setAutomatic(false);
        fetcher.mockClear();
        expect(await auto(later(60))).toMatchObject({ state: 'off' });
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('sends nothing about the user, and reads each source once', async () => {
        const fetcher = sources();
        await taxRateService.check('FR', { force: true, now: NOW, fetcher });
        const urls = fetcher.mock.calls.map(([url]) => String(url));
        expect(new Set(urls).size).toBe(urls.length);
        for (const [url, init] of fetcher.mock.calls as unknown as Array<[string, RequestInit]>) {
            expect(url.startsWith(OPENFISCA_PARAMETER_URL)).toBe(true);
            expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
            expect(init.body).toBeUndefined();
        }
    });
});

describe('correcting a rate by hand', () => {
    const correct = (value: unknown, sourceUrl = 'https://www.legifrance.gouv.fr/jorf/id/X') =>
        taxRateService.setRate({ jurisdiction: 'FR', taxYear: '2026', path: 'socialContributions.crds', value: value as number, sourceUrl });

    it('wins over the app and the official source, until it is removed', async () => {
        expect(await correct(0.007)).toEqual({ success: true });
        expect(crds('2026').value).toBe(0.007);
        await check({ [CRDS]: add({ '2026-01-01': 0.006 }) });
        expect(crds('2026').value).toBe(0.007);
        const official = taxRateService.changes('FR').find(({ origin }) => origin === 'official')!;
        expect(official.state).toBe('proposed');
        await taxRateService.accept(official.id);
        expect(crds('2026').value).toBe(0.006);
        expect(taxRateService.changes('FR').filter(({ origin }) => origin === 'manual')).toEqual([]);
    });

    it('refuses an impossible value, an unknown rate and a source that is not a page', async () => {
        expect(await correct(7)).toEqual({ success: false, error: 'invalid_value' });
        expect(await correct('x')).toEqual({ success: false, error: 'invalid_value' });
        expect(await correct(0.006, 'my notes')).toEqual({ success: false, error: 'invalid_source' });
        expect(await correct(0.006, 'http://example.org')).toEqual({ success: false, error: 'invalid_source' });
        expect(await taxRateService.setRate({ jurisdiction: 'FR', taxYear: '2026', path: 'nowhere.rate', value: 1, sourceUrl: 'https://a.example' })).toEqual({ success: false, error: 'unknown_rate' });
        expect(crds('2026').value).toBe(0.005);
    });

    it('can be removed', async () => {
        await correct(0.007);
        await taxRateService.dismiss(taxRateService.changes('FR')[0].id);
        expect(taxRateService.changes('FR')).toEqual([]);
        expect(crds('2026').value).toBe(0.005);
    });
});

describe('the United Kingdom', () => {
    const dividends = (to: string): Edit => json => JSON.parse(JSON.stringify(json).replaceAll('10.75%', to)) as Json;
    const checkUk = (edits: Record<string, Edit> = {}) => taxRateService.check('UK', { force: true, now: NOW, fetcher: sources(edits) });
    const ordinary = () => resolveRegistryEntry('UK', '2026-27')!.entry.params.dividends.ordinaryRate.value;

    it('says when a figure is no longer on its page, and waits for the user to read it', async () => {
        expect(await checkUk()).toMatchObject({ state: 'done', proposed: 0 });
        expect(await checkUk({ 'tax-on-dividends': dividends('11.75%') })).toMatchObject({ applied: 0, proposed: 1 });
        const [change] = taxRateService.changes('UK');
        expect(change).toMatchObject({ path: 'dividends.ordinaryRate', state: 'proposed', previous: 0.1075, sourceUrl: 'https://www.gov.uk/tax-on-dividends' });
        expect(change.value).toBeUndefined();
        expect(ordinary()).toBe(0.1075);
        // Nothing to accept without a figure
        expect(await taxRateService.accept(change.id)).toEqual({ success: false, error: 'value_needed' });
        await taxRateService.setRate({ jurisdiction: 'UK', taxYear: '2026-27', path: 'dividends.ordinaryRate', value: 0.1175, sourceUrl: change.sourceUrl });
        expect(ordinary()).toBe(0.1175);
        expect(taxRateService.changes('UK')).toHaveLength(1);
        await checkUk({ 'tax-on-dividends': dividends('11.75%') });
        expect(taxRateService.changes('UK')).toMatchObject([{ origin: 'manual', state: 'applied' }]);
    });
});
