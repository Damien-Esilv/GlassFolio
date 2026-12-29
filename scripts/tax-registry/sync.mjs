#!/usr/bin/env node
/**
 * Weekly check of the tax registry against the official sources (Epic E55 — TGLA-353).
 *
 *   node scripts/tax-registry/sync.mjs                    compare with OpenFisca France and GOV.UK, print the report
 *   node scripts/tax-registry/sync.mjs --fixtures <dir>   same, from recorded answers (tests, no network)
 *   node scripts/tax-registry/sync.mjs --record <dir>     save the trimmed answers of the live sources as fixtures
 *   options: --report <file> (Markdown), --write (record the findings in reviewed.json), --today YYYY-MM-DD
 *
 * A finding is a value that differs from its source, or a GOV.UK page whose text changed, that reviewed.json does
 * not list yet. The workflow tax-registry-sync.yml opens a pull request with them: a person updates the registry
 * (and its revision) or keeps the finding as reviewed. Nothing here changes a rate.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareWithOpenFisca, FR_PARAMETER_MAP, OPENFISCA_PARAMETER_URL, trimOpenFiscaParameter } from './adapters/openfisca.mjs';
import { compareWithGovuk, GOVUK_CONTENT_URL, trimGovukContent, UK_PAGES } from './adapters/govuk.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA_DIR = join(ROOT, 'src/services/tax/registry/data');
export const REVIEWED_FILE = join(ROOT, 'scripts/tax-registry/reviewed.json');
const USER_AGENT = 'GlassFolio-tax-registry-sync (+https://github.com/Damien-Esilv/GlassFolio)';
const TIMEOUT_MS = 30_000;

export function readRegistryEntries(dataDir = DATA_DIR) {
  return readdirSync(dataDir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => JSON.parse(readFileSync(join(dataDir, file), 'utf8')));
}

export function readReviewed(file = REVIEWED_FILE) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return { govukFingerprints: parsed.govukFingerprints ?? {}, differences: Array.isArray(parsed.differences) ? parsed.differences : [] };
  } catch {
    return { govukFingerprints: {}, differences: [] };
  }
}

const fixtureName = (kind, id) => `${kind}--${id}.json`;

/**
 * Sources read from the network, or from the files written by --record.
 * @param {{ fixturesDir?: string, fetcher?: typeof fetch }} [options]
 */
export function makeSources({ fixturesDir, fetcher = fetch } = {}) {
  if (fixturesDir) {
    const read = (kind, id) => JSON.parse(readFileSync(join(fixturesDir, fixtureName(kind, id)), 'utf8'));
    return { parameter: async (id) => read('openfisca', id), page: async (slug) => read('govuk', slug) };
  }
  const getJson = async (url) => {
    const response = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response.json();
  };
  return {
    parameter: async (id) => trimOpenFiscaParameter(await getJson(`${OPENFISCA_PARAMETER_URL}${id}`)),
    page: async (slug) => trimGovukContent(await getJson(`${GOVUK_CONTENT_URL}${slug}`)),
  };
}

const differenceKey = (difference) => JSON.stringify([difference.country, difference.taxYear, difference.path, difference.official]);

/** Compare, then keep what reviewed.json does not already list. */
export async function runSync({ entries, sources, reviewed, today }) {
  const fr = await compareWithOpenFisca(entries, sources.parameter);
  const uk = await compareWithGovuk(entries, sources.page, reviewed.govukFingerprints, today);
  const known = new Set(reviewed.differences.map(differenceKey));
  const differences = [...fr, ...uk.differences];
  const newDifferences = differences.filter((difference) => !known.has(differenceKey(difference)));
  const findingsId = createHash('sha256').update(JSON.stringify({ newDifferences, changedPages: uk.changedPages.map((page) => [page.page, uk.fingerprints[page.page]]) })).digest('hex').slice(0, 12);
  return {
    today,
    changed: newDifferences.length > 0 || uk.changedPages.length > 0,
    findingsId,
    differences,
    newDifferences,
    changedPages: uk.changedPages,
    ukTaxYear: uk.currentTaxYear,
    nextReviewed: {
      govukFingerprints: uk.fingerprints,
      // Keep a reviewed difference only while it still exists: one that went away needs no note any more
      differences: differences.map((difference) => {
        const previous = reviewed.differences.find((item) => differenceKey(item) === differenceKey(difference));
        return previous ?? { ...difference, reason: 'To review' };
      }),
    },
  };
}

const show = (value) => (value === null || value === undefined ? '—' : typeof value === 'object' ? `\`${JSON.stringify(value)}\`` : `\`${value}\``);

export function renderReport(result) {
  const lines = [`## Tax registry check (${result.today})`, ''];
  if (!result.changed) {
    lines.push('Every value matches its official source, and no GOV.UK page changed since the last review.');
    return `${lines.join('\n')}\n`;
  }
  if (result.newDifferences.length > 0) {
    lines.push('### Values that differ from their source', '', '| Country | Tax year | Value | Registry | Source says | Source |', '|---|---|---|---|---|---|');
    for (const difference of result.newDifferences) {
      const source = difference.officialCheckedUpTo ? `[link](${difference.officialSource}) (checked up to ${difference.officialCheckedUpTo})` : `[link](${difference.officialSource})`;
      const official = difference.country === 'UK' ? 'figure not found on the page' : show(difference.official);
      lines.push(`| ${difference.country} | ${difference.taxYear} | \`${difference.path}\` | ${show(difference.registry)} | ${official} | ${source} |`);
    }
    lines.push('');
  }
  if (result.changedPages.length > 0) {
    lines.push(`### GOV.UK pages that changed (UK figures of ${result.ukTaxYear ?? 'the current tax year'})`, '');
    for (const page of result.changedPages) lines.push(`- [${page.page}](${page.url})${page.updatedAt ? `, updated ${page.updatedAt.slice(0, 10)}` : ''}`);
    lines.push('');
  }
  lines.push(
    '### To do before merging',
    '',
    '- Check each line against the law itself (OpenFisca can lag a new law by months).',
    '- A rate really changed: update its entry in `src/services/tax/registry/data`, raise the entry `revision`, its `lastVerifiedAt` and the source.',
    '- The registry is right: write why in the `reason` of the line in `scripts/tax-registry/reviewed.json`.',
    '- Nothing is merged automatically (AGENTS.md).',
  );
  return `${lines.join('\n')}\n`;
}

async function record(dir, sources) {
  mkdirSync(dir, { recursive: true });
  for (const { id } of FR_PARAMETER_MAP) writeFileSync(join(dir, fixtureName('openfisca', id)), `${JSON.stringify(await sources.parameter(id), null, 2)}\n`);
  for (const slug of UK_PAGES) writeFileSync(join(dir, fixtureName('govuk', slug)), `${JSON.stringify(await sources.page(slug), null, 2)}\n`);
}

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(args) {
  const today = option(args, '--today') ?? new Date().toISOString().slice(0, 10);
  const recordDir = option(args, '--record');
  if (recordDir) {
    await record(resolve(recordDir), makeSources());
    console.log(`Recorded the official answers in ${recordDir}`);
    return;
  }
  const fixturesDir = option(args, '--fixtures');
  const result = await runSync({
    entries: readRegistryEntries(),
    sources: makeSources({ fixturesDir: fixturesDir ? resolve(fixturesDir) : undefined }),
    reviewed: readReviewed(),
    today,
  });
  const report = renderReport(result);
  const reportFile = option(args, '--report');
  if (reportFile) writeFileSync(reportFile, report);
  else console.log(report);
  if (args.includes('--write')) writeFileSync(REVIEWED_FILE, `${JSON.stringify(result.nextReviewed, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${result.changed}\nfindings=${result.findingsId}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Tax registry check failed: ${error.message}`);
    process.exit(1);
  });
}
