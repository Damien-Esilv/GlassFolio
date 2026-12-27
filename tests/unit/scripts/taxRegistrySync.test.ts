import { mkdtempSync, readFileSync, readdirSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bracketsAt, compareWithOpenFisca, valueAt } from '../../../scripts/tax-registry/adapters/openfisca.mjs';
import { currentUkEntry, pageFingerprint, pageText, UK_PAGES } from '../../../scripts/tax-registry/adapters/govuk.mjs';
import { makeSources, readRegistryEntries, readReviewed, renderReport, runSync } from '../../../scripts/tax-registry/sync.mjs';

const FIXTURES = join(process.cwd(), 'tests/fixtures/tax-registry');
const TODAY = '2026-12-21';

/** A copy of the recorded answers, with one file edited. */
function editedFixtures(file: string, edit: (json: Record<string, unknown>) => void): string {
    const dir = mkdtempSync(join(tmpdir(), 'tax-registry-'));
    cpSync(FIXTURES, dir, { recursive: true });
    const path = join(dir, file);
    const json = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    edit(json);
    writeFileSync(path, JSON.stringify(json));
    return dir;
}

const run = (fixturesDir = FIXTURES, reviewed = readReviewed()) =>
    runSync({ entries: readRegistryEntries(), sources: makeSources({ fixturesDir }), reviewed, today: TODAY });

describe('tax registry sync (TGLA-353)', () => {
    it('finds nothing new on the recorded official answers: the registry and reviewed.json are up to date', async () => {
        const result = await run();
        expect(result.changed).toBe(false);
        expect(result.newDifferences).toEqual([]);
        expect(result.changedPages).toEqual([]);
        // Known differences, each explained: OpenFisca is late on some amounts of 2025, and dates two changes otherwise
        expect(result.differences.map((d: { taxYear: string; path: string }) => `${d.taxYear} ${d.path}`)).toContain('2025 socialContributions.csgCapitalGains');
        expect(readReviewed().differences.filter((d: { reason: string }) => d.reason.length < 40)).toEqual([]);
        expect(renderReport(result)).toContain('Every value matches');
    });

    it('reports a French rate that changed at its source, with the link', async () => {
        const dir = editedFixtures('openfisca--prelevements_sociaux.contributions_sociales.crds.json', json => {
            json.values = { '1996-02-01': 0.005, '2026-01-01': 0.006 };
        });
        const result = await run(dir);
        expect(result.changed).toBe(true);
        expect(result.newDifferences).toEqual([expect.objectContaining({ country: 'FR', taxYear: '2026', path: 'socialContributions.crds', registry: 0.005, official: 0.006 })]);
        const report = renderReport(result);
        expect(report).toContain('`socialContributions.crds`');
        expect(report).toContain('https://api.fr.openfisca.org/latest/parameter/prelevements_sociaux.contributions_sociales.crds');
    });

    it('reports a UK figure that is no longer on its GOV.UK page, and the page as changed', async () => {
        const dir = editedFixtures('govuk--tax-on-dividends.json', json => {
            const parts = json.parts as Array<{ body: string }> | undefined;
            if (parts) for (const part of parts) part.body = part.body.replaceAll('10.75%', '11.75%');
            else json.body = String(json.body).replaceAll('10.75%', '11.75%');
        });
        const result = await run(dir);
        expect(result.newDifferences).toEqual([expect.objectContaining({ country: 'UK', taxYear: '2026-27', path: 'dividends.ordinaryRate', registry: '10.75%' })]);
        expect(result.changedPages.map((page: { page: string }) => page.page)).toEqual(['tax-on-dividends']);
        expect(result.findingsId).toMatch(/^[0-9a-f]{12}$/);
    });

    it('a reviewed difference is not proposed again, and is dropped once it disappears', async () => {
        const reviewed = readReviewed();
        expect(reviewed.differences[0].reason).toContain('LFSS 2026');
        const withoutNote = await run(FIXTURES, { ...reviewed, differences: [] });
        expect(withoutNote.newDifferences).toHaveLength(reviewed.differences.length);
        expect(withoutNote.nextReviewed.differences[0].reason).toBe('To review');
        const gone = { country: 'FR', taxYear: '2024', path: 'pfu.incomeTax', registry: 0.128, official: 0.2, officialSource: 'x', officialCheckedUpTo: null, reason: 'Old note' };
        const result = await run(FIXTURES, { ...reviewed, differences: [...reviewed.differences, gone] });
        expect(result.changed).toBe(false);
        expect(result.nextReviewed.differences).toEqual(reviewed.differences);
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

    it('matches the barème of every French year in the registry', async () => {
        const entries = readRegistryEntries();
        const read = (id: string) => JSON.parse(readFileSync(join(FIXTURES, `openfisca--${id}.json`), 'utf8'));
        const differences = await compareWithOpenFisca(entries, async (id: string) => read(id));
        expect(differences.filter((d: { path: string }) => d.path === 'incomeTax.brackets')).toEqual([]);
    });

    it('turns a GOV.UK page into stable text and picks the UK tax year of today', () => {
        const page = { base_path: '/x', public_updated_at: null, body: '<p>Allowance:&nbsp;<strong>&pound;3,000</strong></p>' };
        expect(pageText(page)).toBe('Allowance: £3,000');
        expect(pageFingerprint(page)).toBe(pageFingerprint({ ...page, body: '<p>Allowance: <b>£3,000</b></p>' }));
        const entries = readRegistryEntries();
        expect(currentUkEntry(entries, '2026-04-05')?.taxYear).toBe('2025-26');
        expect(currentUkEntry(entries, '2026-04-06')?.taxYear).toBe('2026-27');
        expect(readdirSync(FIXTURES).filter(file => file.startsWith('govuk--')).map(file => file.slice(7, -5)).sort()).toEqual([...UK_PAGES]);
    });
});
