#!/usr/bin/env node
/**
 * Weekly check of the tax registry against the official sources (Epics E55, E60 — TGLA-353, TGLA-440): OpenFisca France,
 * the GOV.UK guidance, the other official pages the registry gives as its sources, and the calculators of both States.
 *
 *   node scripts/tax-registry/sync.mjs          compare, print the report, and fail if a source can no longer be read
 *   options: --write (keep the answers as the copies of the last review, and the findings in reviewed.json),
 *            --report <file> (instead of printing it), --alert <file> (instead of failing), --today YYYY-MM-DD
 *
 * A finding is a value that differs from its source, a page whose figures changed or a calculator that answers otherwise.
 * The workflow tax-registry-sync.yml opens a pull request with them: a person updates the registry (and its revision) or
 * keeps the finding as reviewed. Nothing here changes a rate.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { movedOn } from './adapters/figures.mjs';
import { compareWithGovuk, govukFigures, UK_PAGES } from './adapters/govuk.mjs';
import { compareWithOfficialPages, officialPagesOf, onlyByHand } from './adapters/officialPages.mjs';
import { compareWithOpenFisca, FR_PARAMETER_MAP } from './adapters/openfisca.mjs';
import { COPIES_DIR, liveSources, readCopies, ROOT, SOURCES, writeCopies } from './sources.mjs';

const DATA_DIR = join(ROOT, 'src/services/tax/registry/data');
const REVIEWED_FILE = 'scripts/tax-registry/reviewed.json';

export function readRegistryEntries() {
  return readdirSync(DATA_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => JSON.parse(readFileSync(join(DATA_DIR, file), 'utf8')));
}

export const readReviewed = () => JSON.parse(readFileSync(join(ROOT, REVIEWED_FILE), 'utf8'));

/** The last entry of a country that has begun: the one the app uses today, even when the year after it has none yet. */
export const entryInForce = (entries, country, today) => entries.filter(({ countryCode, period }) => countryCode === country && period.start <= today).sort((a, b) => a.period.start.localeCompare(b.period.start)).at(-1);

/** What time asks of an entry: the one of the next year, and the law of a measure that has begun before it was published. */
function overdue(entry, today) {
  const { countryCode: country, taxYear, params, period, sources } = entry;
  const begun = Number(today.slice(0, 4)) - (today.slice(5) < period.start.slice(5) ? 1 : 0);
  return [
    ...(today > period.end ? [{ country, taxYear: taxYear.includes('-') ? `${begun}-${String(begun + 1).slice(2)}` : String(begun), path: '(the year itself)', registry: `the app goes on with ${taxYear}`, official: 'has begun', officialSource: null, officialCheckedUpTo: null }] : []),
    ...Object.entries(params).filter(([, group]) => group.period?.pending && group.period.start <= today).map(([name, group]) => ({
      country, taxYear, path: `${name}.period`, registry: 'pending', official: `was to begin on ${group.period.start}: is the law published?`, officialSource: sources.find(({ id }) => id === group.period.sourceId).sourceUrl, officialCheckedUpTo: null,
    })),
  ];
}

const differenceKey = ({ country, taxYear, path, official }) => JSON.stringify([country, taxYear, path, official]);
/** A day of its own is no change of a parameter */
const sameParameter = (a, b) => JSON.stringify({ ...a, lastValueStillValidOn: null }) === JSON.stringify({ ...b, lastValueStillValidOn: null });

/** Compare with the registry and with the copies of the last review, then keep what reviewed.json does not already list. */
export async function runSync({ entries, sources, copies, reviewed, today }) {
  const unreadable = [];
  /** What answers, by address. What does not is said, and the rest goes on. */
  const readAll = async (source, asked) => {
    const answers = new Map();
    for (const one of asked) {
      const url = SOURCES[source].url(one);
      if (unreadable.some((item) => item.source === source && item.url === url)) continue;
      try {
        answers.set(one, await sources[source](one, today));
      } catch (error) {
        unreadable.push({ source, url, reason: error.message });
      }
    }
    return answers;
  };
  const fr = entryInForce(entries, 'FR', today);
  const uk = entryInForce(entries, 'UK', today);
  const inForce = [fr, uk];
  const { calculators } = copies;
  const [openfisca, govuk, pages, ...answers] = await Promise.all([
    readAll('openfisca', new Set(FR_PARAMETER_MAP.map(({ id }) => id))),
    readAll('govuk', UK_PAGES),
    readAll('pages', new Set(inForce.flatMap(officialPagesOf).map(({ url }) => url))),
    // One walk through the questions of HMRC says whether they are the same: the first case is asked them all
    ...Object.entries(calculators).map(async ([name, { cases }]) => [name, await readAll(name, name === 'estateValue' ? cases.slice(0, 1) : cases)]),
  ]);

  const differences = [
    ...compareWithOpenFisca(entries, openfisca),
    ...inForce.flatMap((entry) => compareWithOfficialPages(entry, pages)),
    ...compareWithGovuk(uk, govuk),
    ...inForce.flatMap((entry) => overdue(entry, today)),
  ];
  const known = new Set(reviewed.differences.map(differenceKey));
  const newDifferences = differences.filter((difference) => !known.has(differenceKey(difference)));
  const still = new Set(differences.map(differenceKey));
  const unread = new Set(unreadable.map(({ url }) => url));

  const moved = (source, pages, summary) => [...pages].flatMap(([id, page]) => {
    const change = movedOn(summary(copies[source].get(id)), summary(page));
    return change ? [{ source, id, url: SOURCES[source].url(id), updatedAt: summary(page).updatedAt, ...change }] : [];
  });
  const changedPages = [...moved('govuk', govuk, (page) => page && govukFigures(page)), ...moved('pages', pages, (page) => page)];
  const changedAnswers = answers.flatMap(([calculator, given]) => [...given].filter(([{ answer }, after]) => answer !== after).map(([{ answer: before, ...asked }, after]) => ({ calculator, url: SOURCES[calculator].url(), asked, before, after })));

  /** The former copies, but for what changed */
  const next = (source, pages) => new Map([...copies[source], ...changedPages.filter((page) => page.source === source).map(({ id }) => [id, pages.get(id)])]);
  return {
    today,
    changed: newDifferences.length > 0 || changedPages.length > 0 || changedAnswers.length > 0,
    findingsId: createHash('sha256').update(JSON.stringify([newDifferences.map(differenceKey), changedPages, changedAnswers])).digest('hex').slice(0, 12),
    differences,
    newDifferences,
    changedPages,
    changedAnswers,
    unreadable,
    byHand: inForce.map((entry) => ({ country: entry.countryCode, paths: onlyByHand(entry) })),
    // A note is kept while its difference exists, or while nobody can tell
    nextReviewed: { differences: [...reviewed.differences.filter((difference) => still.has(differenceKey(difference)) || unread.has(difference.officialSource)), ...newDifferences.map((difference) => ({ ...difference, reason: 'To review' }))] },
    copies: {
      openfisca: new Map([...copies.openfisca, ...[...openfisca].filter(([id, parameter]) => !sameParameter(parameter, copies.openfisca.get(id)))]),
      govuk: next('govuk', govuk),
      pages: next('pages', pages),
      calculators: Object.fromEntries(answers.map(([name, given]) => [name, unread.has(SOURCES[name].url()) ? calculators[name] : { checkedAt: today, cases: calculators[name].cases.map((one) => ({ ...one, answer: given.get(one) ?? one.answer })) }])),
    },
  };
}

const show = (value) => (value === null || value === undefined ? '—' : `\`${typeof value === 'object' ? JSON.stringify(value) : value}\``);
const link = (url) => `[${url.split('/').at(-1)}](${url})`;

export function renderReport({ today, changed, newDifferences, changedPages, changedAnswers, unreadable, byHand }) {
  const lines = [`## Tax registry check (${today})`, ''];
  if (unreadable.length > 0) lines.push('Some sources could not be read: see the alert.', '');
  if (!changed) {
    lines.push(unreadable.length > 0 ? 'Nothing changed in the others.' : 'Every value matches its official source, and nothing changed there since the last review.');
    return `${lines.join('\n')}\n`;
  }
  if (newDifferences.length > 0) {
    lines.push('### Values that differ from their source', '', '| Country | Tax year | Value | Registry | Source says | Source |', '|---|---|---|---|---|---|');
    for (const { country, taxYear, path, registry, official, officialSource, officialCheckedUpTo } of newDifferences) {
      lines.push(`| ${country} | ${taxYear} | \`${path}\` | ${show(registry)} | ${show(official)} | ${officialSource ? `[link](${officialSource})` : '—'}${officialCheckedUpTo ? ` (up to ${officialCheckedUpTo.slice(0, 10)})` : ''} |`);
    }
    lines.push('');
  }
  if (changedPages.length > 0) {
    lines.push('### Official pages that changed', '');
    for (const { url, updatedAt, added, removed } of changedPages) {
      const news = [...(added.length > 0 ? [`new ${added.join(', ')}`] : []), ...(removed.length > 0 ? [`gone ${removed.join(', ')}`] : [])];
      lines.push(`- ${link(url)}${updatedAt ? `, updated ${updatedAt}` : ''}: ${news.join('; ') || 'in words only'}`);
    }
    lines.push('');
  }
  if (changedAnswers.length > 0) {
    lines.push('### Calculators of the State that answer otherwise', '', '| Calculator | Asked | Before | Now |', '|---|---|---|---|');
    for (const { url, asked, before, after } of changedAnswers) lines.push(`| ${link(url)} | ${show(asked)} | ${show(before)} | ${show(after)} |`);
    lines.push('');
  }
  lines.push(
    '### To do before merging',
    '',
    '- Check each line against the law itself (OpenFisca can lag a new law by months).',
    '- A rate really changed: update its entry in `src/services/tax/registry/data`, raise the entry `revision`, its `lastVerifiedAt` and the source.',
    '- The registry is right: write why in the `reason` of the line in `scripts/tax-registry/reviewed.json`.',
    '- A page or a calculator changed: its copy in `tests/fixtures/tax-registry` is already up to date in this branch; the tests say whether the app still agrees.',
    `- No program can read the source of some values: after a new finance law or Budget, check them by hand. ${byHand.map(({ country, paths }) => `${country}: ${paths.map((path) => `\`${path}\``).join(', ')}.`).join(' ')}`,
    '- Nothing is merged automatically (AGENTS.md).',
  );
  return `${lines.join('\n')}\n`;
}

/** Said when a source can no longer be read, and how to mend it; empty when all of them were. */
export function renderAlert({ today, unreadable }) {
  if (unreadable.length === 0) return '';
  const lines = [
    `## Official sources that the weekly check could not read (${today})`,
    '',
    'The app keeps working with the figures of the last review. But nobody checks what depends on these sources until they are read again.',
    '',
  ];
  for (const [source, { name, app, file }] of Object.entries(SOURCES)) {
    const failed = unreadable.filter((item) => item.source === source);
    if (failed.length === 0) continue;
    lines.push(`### ${name}`, '', ...failed.map(({ url, reason }) => `- ${url}: ${reason}`), '', `In the app: ${app}.`, '', `Where to mend it: ${file}`, '');
  }
  lines.push(
    '### What to do',
    '',
    '1. Open the link. The site is only down: nothing to do, this alert closes by itself once everything is read again.',
    '2. It moved, or it asks and says things otherwise: adapt the file named above.',
    '3. Run `node scripts/tax-registry/sync.mjs --write`, then `npm test`: the tests name what is left.',
  );
  return `${lines.join('\n')}\n`;
}

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

/**
 * Writes what a check found, where the options say. On schedule, GitHub runs the workflow of the default branch with the
 * script of develop: a workflow older than this file does not know all that is written here. So the files are staged at
 * once, and a source that cannot be read fails the run unless the alert is asked for.
 */
export function finish(result, args, { root = ROOT, env = process.env } = {}) {
  const report = renderReport(result);
  const alert = renderAlert(result);
  const reportFile = option(args, '--report');
  const alertFile = option(args, '--alert');
  if (reportFile) writeFileSync(reportFile, report);
  else console.log(report);
  if (alertFile) writeFileSync(alertFile, alert);
  if (args.includes('--write')) {
    writeCopies(result.copies, root);
    writeFileSync(join(root, REVIEWED_FILE), `${JSON.stringify(result.nextReviewed, null, 2)}\n`);
    if (env.GITHUB_OUTPUT) execFileSync('git', ['add', REVIEWED_FILE, COPIES_DIR], { cwd: root });
  }
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `changed=${result.changed}\nfindings=${result.findingsId}\nunreadable=${result.unreadable.length > 0}\n`);
  if (alert && !alertFile) throw new Error(`some sources could not be read.\n\n${alert}`);
}

async function main(args) {
  const today = option(args, '--today') ?? new Date().toISOString().slice(0, 10);
  finish(await runSync({ entries: readRegistryEntries(), sources: liveSources(), copies: readCopies(), reviewed: readReviewed(), today }), args);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Tax registry check failed: ${error.message}`);
    process.exit(1);
  });
}
