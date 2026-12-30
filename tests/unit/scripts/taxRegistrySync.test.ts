/** The weekly check of the tax registry (TGLA-353, TGLA-440), on the answers recorded at the last review: tests/fixtures/tax-registry. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bracketsAt, compareWithOpenFisca, valueAt } from '../../../scripts/tax-registry/adapters/openfisca.mjs';
import { pageText, UK_PAGES } from '../../../scripts/tax-registry/adapters/govuk.mjs';
import { officialPagesOf } from '../../../scripts/tax-registry/adapters/officialPages.mjs';
import { liveSources, readCopies, recordedSources } from '../../../scripts/tax-registry/sources.mjs';
import { entryInForce, finish, readRegistryEntries, readReviewed, renderAlert, renderReport, runSync } from '../../../scripts/tax-registry/sync.mjs';

const TODAY = '2026-12-31';
const COPIES = readCopies();
type Sources = ReturnType<typeof recordedSources>;

/** The check, with some answers that changed since the last review. */
const run = (changed: Partial<Sources> = {}, reviewed = readReviewed(), today = TODAY, entries = readRegistryEntries()) =>
    runSync({ entries, sources: { ...recordedSources(COPIES), ...changed }, copies: COPIES, reviewed, today });

const SHEET = 'https://www.service-public.gouv.fr/particuliers/vosdroits/F10203';
const recorded = recordedSources(COPIES);
const closed = async (): Promise<never> => { throw new Error('did not take the answers of the app: its form changed'); };
/** The page was edited: the same figures, another date */
const reworded = async (url: string): Promise<object> => ({ ...(await recorded.pages(url)), ...(url === SHEET ? { updatedAt: '2027-01-02' } : {}) });

describe('the weekly check of the tax registry', () => {
    it('finds nothing new on the answers of the last review: the registry and reviewed.json are up to date', async () => {
        const result = await run();
        expect(result).toMatchObject({ changed: false, newDifferences: [], changedPages: [], changedAnswers: [], unreadable: [] });
        // Known differences, each explained: OpenFisca is late on some amounts of 2025, and dates two changes otherwise
        expect(result.differences.map((d: { taxYear: string; path: string }) => `${d.taxYear} ${d.path}`)).toContain('2025 socialContributions.csgCapitalGains');
        expect(readReviewed().differences.filter((d: { reason: string }) => d.reason.length < 40)).toEqual([]);
        expect(renderReport(result)).toContain('Every value matches');
    });

    it('reports a French rate that changed at its source, with the link', async () => {
        const id = 'prelevements_sociaux.contributions_sociales.crds';
        const result = await run({ openfisca: async asked => (asked === id ? { id, values: { '1996-02-01': 0.005, '2026-01-01': 0.006 } } : recorded.openfisca(asked)) });
        expect(result.changed).toBe(true);
        expect(result.newDifferences).toEqual([expect.objectContaining({ country: 'FR', taxYear: '2026', path: 'socialContributions.crds', registry: 0.005, official: 0.006 })]);
        expect(renderReport(result)).toContain('`socialContributions.crds`');
        expect(renderReport(result)).toContain(`https://api.fr.openfisca.org/latest/parameter/${id}`);
    });

    it('reports a UK figure that is no longer on its GOV.UK page, and what moved on the page', async () => {
        const result = await run({ govuk: async slug => JSON.parse(JSON.stringify(await recorded.govuk(slug)).replaceAll('10.75%', '11.75%')) });
        expect(result.newDifferences).toEqual([expect.objectContaining({ country: 'UK', taxYear: '2026-27', path: 'dividends.ordinaryRate', registry: '10.75%', official: 'not on the page' })]);
        expect(result.changedPages).toEqual([expect.objectContaining({ url: 'https://www.gov.uk/tax-on-dividends', added: ['11.75 %'], removed: ['10.75 %'] })]);
        expect(renderReport(result)).toMatch(/\[tax-on-dividends\]\(https:\/\/www\.gov\.uk\/tax-on-dividends\), updated [\d-]+: new 11\.75 %; gone 10\.75 %/);
        expect(result.findingsId).toMatch(/^[0-9a-f]{12}$/);
    });

    it('reports a gift whose limit changed on its French page, though no program publishes it as data', async () => {
        const result = await run({ pages: async url => {
            const page = await recorded.pages(url);
            return url === SHEET ? { ...page, updatedAt: '2027-01-01', figures: [...page.figures.filter((figure: string) => figure !== '31 865 €'), '70 000 €'] } : page;
        } });
        expect(result.newDifferences).toEqual([expect.objectContaining({ country: 'FR', path: 'gifts.familyCash', registry: '31 865 €', official: 'not on the page', officialSource: SHEET })]);
        expect(renderReport(result)).toContain(`[F10203](${SHEET}), updated 2027-01-01: new 70 000 €; gone 31 865 €`);
    });

    it('reports a time limit that changed on its British page, though the app does not check it itself', async () => {
        const url = 'https://www.gov.uk/alter-a-will-after-a-death';
        const result = await run({ pages: async asked => {
            const page = await recorded.pages(asked);
            return asked === url ? { ...page, updatedAt: '2027-01-01', figures: ['1 year', '6 months'] } : page;
        } });
        expect(result.newDifferences).toEqual([expect.objectContaining({ country: 'UK', path: 'afterDeath.variationWithin', registry: '2 years', official: 'not on the page', officialSource: url })]);
        expect(renderReport(result)).toContain(`[alter-a-will-after-a-death](${url}), updated 2027-01-01: new 1 year; gone 2 years`);
    });

    it('says when a page changed in words only', async () => {
        const result = await run({ pages: reworded });
        expect(result.newDifferences).toEqual([]);
        expect(renderReport(result)).toContain(`[F10203](${SHEET}), updated 2027-01-02: in words only`);
    });

    it('names what is left to a person, in both countries', async () => {
        const report = renderReport(await run({ pages: reworded }));
        expect(report).toMatch(/check them by hand\. FR: .*`specialAllowances\.senior`.*\. UK: .*`selfAssessment\.foreignInterestOnMainReturn`/);
    });

    it('reports a calculator of the State that answers otherwise', async () => {
        const result = await run({ succession: async given => (given.heir === 'child' && given.amount === 150_000 ? 7_500 : given.answer) });
        expect(result.changedAnswers).toEqual([expect.objectContaining({ calculator: 'succession', before: 8_194, after: 7_500 })]);
        expect(renderReport(result)).toMatch(/child.*150000.*8194.*7500/);
        // The new answer is what the app has to find from now on (officialSimulators.test.ts)
        expect(result.copies.calculators.succession.checkedAt).toBe(TODAY);
        expect(result.copies.calculators.succession.cases).toContainEqual({ heir: 'child', amount: 150_000, answer: 7_500 });
    });

    it('a reviewed difference is not proposed again, and is dropped once it disappears', async () => {
        const reviewed = readReviewed();
        expect(reviewed.differences[0].reason).toContain('LFSS 2026');
        const withoutNote = await run({}, { differences: [] });
        expect(withoutNote.newDifferences).toHaveLength(reviewed.differences.length);
        expect(withoutNote.nextReviewed.differences[0].reason).toBe('To review');
        const gone = { country: 'FR', taxYear: '2024', path: 'pfu.incomeTax', registry: 0.128, official: 0.2, officialSource: 'x', officialCheckedUpTo: null, reason: 'Old note' };
        const result = await run({}, { differences: [...reviewed.differences, gone] });
        expect(result.changed).toBe(false);
        expect(result.nextReviewed.differences).toEqual(reviewed.differences);
    });

    it('asks for the entry of a year that has begun, and for the law of a measure that should have', async () => {
        const later = await run({}, readReviewed(), '2028-01-02');
        const news = later.newDifferences.map(({ country, taxYear, path }: { country: string; taxYear: string; path: string }) => `${country} ${taxYear} ${path}`);
        expect(news).toContain('FR 2028 (the year itself)');
        expect(news).toContain('UK 2027-28 (the year itself)');
        const entries = readRegistryEntries();
        const late = async (): Promise<string[]> => (await run({}, readReviewed(), '2027-01-01', entries)).newDifferences.map(({ path }: { path: string }) => path);
        expect(await late()).not.toContain('reducedGifts.period');
        entryInForce(entries, 'FR', '2027-01-01').params.reducedGifts.period.pending = true;
        expect(await late()).toContain('reducedGifts.period');
    });

    it('reads OpenFisca values and barèmes at a date', () => {
        const values = { '2018-01-01': 0.099, '2019-01-01': 0.092, '2026-01-01': 0.106 };
        expect(valueAt(values, '2025-12-31')).toBe(0.092);
        expect(valueAt(values, '2026-12-31')).toBe(0.106);
        expect(valueAt(values, '2017-12-31')).toBeNull();
        expect(bracketsAt({ '2025-01-01': { '0': 0, '11600': 0.11, '29579': 0.3 } }, '2025-12-31')).toEqual([
            { from: 0, to: 11600, rate: 0 }, { from: 11600, to: 29579, rate: 0.11 }, { from: 29579, to: null, rate: 0.3 },
        ]);
    });

    it('matches the barème of every French year in the registry', () => {
        expect(compareWithOpenFisca(readRegistryEntries(), COPIES.openfisca).filter((d: { path: string }) => d.path === 'incomeTax.brackets')).toEqual([]);
    });

    it('turns a GOV.UK page into stable text', () => {
        const page = { base_path: '/x', public_updated_at: null, body: '<p>Allowance:&nbsp;<strong>&pound;3,000</strong></p>' };
        expect(pageText(page)).toBe('Allowance: £3,000');
        expect(pageText({ ...page, body: '<p>Allowance: <b>£3,000</b></p>' })).toBe('Allowance: £3,000');
    });

    it('compares the last year that has begun: a new one keeps being checked before its entry is written', () => {
        const entries = readRegistryEntries();
        const year = (country: string, day: string): string | undefined => entryInForce(entries, country, day)?.taxYear;
        expect(['2026-04-05', '2026-04-06', '2029-01-01'].map(day => year('UK', day))).toEqual(['2025-26', '2026-27', '2026-27']);
        expect(['2025-12-31', '2026-01-01', '2029-01-01'].map(day => year('FR', day))).toEqual(['2025', '2026', '2026']);
    });

    it('has a copy of each page it reads, and no other', () => {
        expect(readdirSync(join(process.cwd(), 'tests/fixtures/tax-registry')).filter(file => file.startsWith('govuk--')).map(file => file.slice(7, -5)).sort()).toEqual(UK_PAGES.map(slug => slug.split('/').at(-1)).sort());
        const cited = new Set(['FR', 'UK'].flatMap(country => officialPagesOf(entryInForce(readRegistryEntries(), country, TODAY)) as Array<{ url: string }>).map(({ url }) => url));
        expect([...COPIES.pages.keys()].sort()).toEqual([...cited].sort());
    });
});

describe('a source that can no longer be read', () => {
    it('does not stop the rest, nor hide what was already known about it', async () => {
        const down = await run({ openfisca: async () => { throw new Error('answered 503'); }, succession: closed });
        expect(down.unreadable).toContainEqual({ source: 'succession', url: 'https://www.service-public.gouv.fr/simulateur/calcul/droits-succession', reason: 'did not take the answers of the app: its form changed' });
        expect(down).toMatchObject({ changed: false, newDifferences: [], changedAnswers: [] });
        // The copies and the notes of what was not read stay as they are
        expect(down.nextReviewed).toEqual(readReviewed());
        expect(down.copies.openfisca).toEqual(COPIES.openfisca);
        expect(renderReport(down)).not.toContain('Every value matches');
    });

    it('is said once, in an alert that names what stops in the app, the file to fix and how', async () => {
        const alert = renderAlert(await run({ succession: closed, pages: async url => { if (url === SHEET) throw new Error('answered 404'); return recorded.pages(url); } }));
        expect(alert.match(/its form changed/g)).toHaveLength(1);
        expect(alert).toContain('https://www.service-public.gouv.fr/simulateur/calcul/droits-succession');
        expect(alert).toContain('« Open it filled in »');
        expect(alert).toContain('src/services/tax/registry/sources/simulators.mjs');
        expect(alert).toContain(`${SHEET}: answered 404`);
        expect(alert).toContain('node scripts/tax-registry/sync.mjs --write');
        expect(renderAlert(await run())).toBe('');
    });
});

describe('the network', () => {
    const answers = (...given: Array<number | object>) => {
        const queue = [...given];
        return vi.fn(async () => {
            const next = queue.length > 1 ? queue.shift() : queue[0];
            return typeof next === 'number' ? new Response('no', { status: next }) : new Response(JSON.stringify(next));
        });
    };
    const wait = async (): Promise<void> => undefined;

    it('is asked again after a failure', async () => {
        const fetcher = answers(503, { id: 'x', values: {} });
        expect(await liveSources({ fetcher, wait }).openfisca('x')).toMatchObject({ id: 'x' });
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('is not asked again for a page that is gone, nor for the other pages of a site that is down', async () => {
        const gone = answers(404);
        await expect(liveSources({ fetcher: gone, wait }).govuk('x')).rejects.toThrow('answered 404');
        expect(gone).toHaveBeenCalledTimes(1);
        const down = answers(503);
        const sources = liveSources({ fetcher: down, wait });
        await expect(sources.govuk('x')).rejects.toThrow('answered 503');
        await expect(sources.govuk('y')).rejects.toThrow('answered 503');
        expect(down).toHaveBeenCalledTimes(3);
    });

    it('sends no name and no project', async () => {
        const fetcher = answers({ id: 'x', values: {} });
        await liveSources({ fetcher, wait }).openfisca('x');
        const [, { headers }] = fetcher.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
        expect(headers['User-Agent']).toBe('tax-registry-check');
    });
});

/**
 * GitHub runs on schedule the workflow of the default branch, with the script of develop: between two versions, a workflow
 * that is already published meets a newer script. The one of version 1.2 gives `--write --report <file>` and nothing else.
 */
describe('what a check leaves behind', () => {
    let root: string;
    const file = (name: string): string => join(root, name);
    const read = (name: string): string => readFileSync(file(name), 'utf8');
    const inWorkflow = (): { root: string; env: Record<string, string> } => ({ root, env: { GITHUB_OUTPUT: file('output') } });

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'tax-registry-'));
        for (const dir of ['scripts/tax-registry', 'tests/fixtures/tax-registry']) mkdirSync(file(dir), { recursive: true });
        execFileSync('git', ['init', '-q'], { cwd: root });
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('is a report in the file asked for, and what the workflow does next', async () => {
        const result = await run({ pages: reworded });
        finish(result, ['--report', file('report.md')], inWorkflow());
        expect(read('report.md')).toBe(renderReport(result));
        expect(read('output')).toBe(`changed=true\nfindings=${result.findingsId}\nunreadable=false\n`);
    });

    it('is every file it wrote, ready to be committed: what the reviewer sees is what the tests read', async () => {
        const result = await run({ pages: reworded });
        finish(result, ['--write', '--report', file('report.md')], inWorkflow());
        const staged = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: root, encoding: 'utf8' });
        expect(staged).toContain('scripts/tax-registry/reviewed.json');
        expect(staged).toContain('tests/fixtures/tax-registry/official-pages.json');
        expect(staged).not.toContain('report.md');
        expect(JSON.parse(read('tests/fixtures/tax-registry/official-pages.json'))[SHEET].updatedAt).toBe('2027-01-02');
    });

    it('is a run that fails when a source cannot be read and nobody asks for the alert, once the report is written', async () => {
        const down = await run({ succession: closed });
        expect(() => finish(down, ['--report', file('report.md')], inWorkflow())).toThrow('its form changed');
        expect(read('report.md')).toContain('could not be read');
        finish(down, ['--report', file('report.md'), '--alert', file('alert.md')], inWorkflow());
        expect(read('alert.md')).toBe(renderAlert(down));
        expect(read('output')).toMatch(/unreadable=true\n$/);
    });
});

describe('the workflow that runs it every Monday', () => {
    const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/tax-registry-sync.yml'), 'utf8');
    const step = (name: string): string => {
        const start = workflow.indexOf(`- name: ${name}`);
        expect(start, `step « ${name} »`).toBeGreaterThan(-1);
        const next = workflow.indexOf('- name:', start + 1);
        return workflow.slice(start, next === -1 ? undefined : next);
    };

    it('raises one alert at a time and turns red, after everything else is done; the alert closes by itself', () => {
        // Asked for apart: the check goes on, and what could be read is still proposed
        expect(step('Compare with the official sources')).toContain('--alert "$RUNNER_TEMP/alert.md"');
        const alert = step('Say which sources can no longer be read');
        expect(alert).toContain("steps.sync.outputs.unreadable == 'true'");
        expect(alert).toContain('gh issue edit');
        expect(alert).toContain('::error::');
        expect(alert).toContain('exit 1');
        expect(workflow.indexOf('Say which sources')).toBeGreaterThan(workflow.indexOf('Push the branch and open'));
        const closing = step('Close the alert once everything is read again');
        expect(closing).toContain("steps.sync.outputs.unreadable == 'false'");
        expect(closing).toContain('gh issue close');
    });
});
