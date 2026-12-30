/**
 * Where the weekly check reads the official sources (Epics E55, E60 — TGLA-353, TGLA-440): on the network, or in the copies
 * kept at the last review (tests/fixtures/tax-registry), which the tests read too.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESTATE_CHECKER, SUCCESSION_CALCULATOR, USUFRUCT_CALCULATOR } from '../../src/services/tax/registry/sources/simulators.mjs';
import { askEstateValue, askSuccession, askUsufruct } from './adapters/calculators.mjs';
import { GOVUK_CONTENT_URL, trimGovukContent, UK_PAGES } from './adapters/govuk.mjs';
import { readableAddress, trimOfficialPage } from './adapters/officialPages.mjs';
import { FR_PARAMETER_MAP, OPENFISCA_PARAMETER_URL, trimOpenFiscaParameter } from './adapters/openfisca.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const COPIES_DIR = 'tests/fixtures/tax-registry';
const SIMULATORS_FILE = 'src/services/tax/registry/sources/simulators.mjs';

/** What is read: its address, what stops in the app when it can no longer be, and the file that says how to read it. */
export const SOURCES = Object.freeze({
  openfisca: {
    name: 'OpenFisca France',
    url: (id) => `${OPENFISCA_PARAMETER_URL}${id}`,
    app: 'the weekly check of the French rates, on each device, reads the same address',
    file: 'src/services/tax/registry/sources/openfisca.mjs',
  },
  govuk: {
    name: 'GOV.UK guidance',
    url: (slug) => `https://www.gov.uk/${slug}`,
    app: 'the weekly check of the UK figures, on each device, reads the same page',
    file: 'src/services/tax/registry/sources/govuk.mjs',
  },
  pages: {
    name: 'Official pages that the registry gives as its sources',
    url: (url) => url,
    app: 'the app shows this page as the source of its figures',
    file: 'the `sourceUrl` in src/services/tax/registry/data when the page moved, else scripts/tax-registry/adapters/officialPages.mjs',
  },
  succession: {
    name: 'Inheritance calculator of service-public.gouv.fr',
    url: () => SUCCESSION_CALCULATOR,
    app: '« Open it filled in », on the page Inheritance (France), sends the same answers: it may open an empty form',
    file: SIMULATORS_FILE,
  },
  usufruct: {
    name: 'Usufruct calculator of service-public.gouv.fr',
    url: () => USUFRUCT_CALCULATOR,
    app: 'nothing: only this check asks it',
    file: SIMULATORS_FILE,
  },
  estateValue: {
    name: 'Inheritance Tax checker of HMRC',
    url: () => ESTATE_CHECKER,
    app: 'the page Inheritance (UK) gives the answers to copy, in the order of its questions: they may no longer match',
    file: SIMULATORS_FILE,
  },
});

const PAGES_FILE = 'official-pages.json';
const CALCULATORS_FILE = 'calculators.json';
/** A manual page has a path: the file is named after its last part */
const copyName = (kind, id) => `${kind}--${id.split('/').at(-1)}.json`;

/** The answers of the last review. What was never read has none. */
export function readCopies() {
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(join(ROOT, COPIES_DIR, file), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    }
  };
  const named = (kind, ids) => new Map(ids.map((id) => [id, read(copyName(kind, id))]).filter(([, copy]) => copy));
  return {
    openfisca: named('openfisca', FR_PARAMETER_MAP.map(({ id }) => id)),
    govuk: named('govuk', UK_PAGES),
    pages: new Map(Object.entries(read(PAGES_FILE) ?? {})),
    calculators: read(CALCULATORS_FILE),
  };
}

export function writeCopies(copies, root = ROOT) {
  const write = (file, copy) => writeFileSync(join(root, COPIES_DIR, file), `${JSON.stringify(copy, null, 2)}\n`);
  for (const kind of ['openfisca', 'govuk']) for (const [id, copy] of copies[kind]) write(copyName(kind, id), copy);
  write(PAGES_FILE, Object.fromEntries([...copies.pages].sort(([a], [b]) => a.localeCompare(b))));
  write(CALCULATORS_FILE, copies.calculators);
}

/** The sources as they answered at the last review. */
export function recordedSources(copies) {
  const from = (kind) => async (id) => copies[kind].get(id) ?? Promise.reject(new Error('was never read'));
  const answered = async (/** @type {{ answer: number, [asked: string]: unknown }} */ { answer }) => answer;
  return { openfisca: from('openfisca'), govuk: from('govuk'), pages: from('pages'), succession: answered, usufruct: answered, estateValue: answered };
}

const TIMEOUT_MS = 30_000;
/** Before each try, in ms */
const TRIES = [0, 5_000, 30_000];
const LONGEST_CHAIN = 10;
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

/**
 * The sources on the network. An error says what went wrong, once for a whole site that is down.
 * @param {{ fetcher?: typeof fetch, wait?: (ms: number) => Promise<void> }} [options]
 */
export function liveSources({ fetcher = fetch, wait = pause } = {}) {
  /** Site → why it did not answer: its other pages are not asked for */
  const down = new Map();

  async function ask(url, { fields, headers, ...options } = {}) {
    const { host } = new URL(url);
    if (down.has(host)) throw new Error(down.get(host));
    let reason;
    for (const delay of TRIES) {
      if (delay > 0) await wait(delay);
      const response = await fetcher(url, {
        ...options,
        ...(fields ? { method: 'POST', body: new URLSearchParams(fields).toString() } : {}),
        headers: { 'User-Agent': 'tax-registry-check', ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).catch((error) => { reason = error.cause?.code ?? error.message; });
      if (!response) continue;
      if (response.status < 400) return response;
      reason = `answered ${response.status}`;
      // This page is gone: the site is not
      if (response.status === 404 || response.status === 410) throw new Error(reason);
    }
    down.set(host, reason);
    throw new Error(reason);
  }

  const post = async (url, fields) => (await ask(url, { fields })).text();

  /** One visit of a site that follows its visitor with cookies, from page to page */
  function visit() {
    const cookies = new Map();
    return async (start, answers) => {
      let url = start;
      let fields = answers;
      for (let hops = 0; hops < LONGEST_CHAIN; hops += 1) {
        const response = await ask(url, { fields, redirect: 'manual', headers: { Cookie: [...cookies].map((pair) => pair.join('=')).join('; ') } });
        for (const [, name, value] of response.headers.getSetCookie().map((cookie) => /^([^=]+)=([^;]*)/.exec(cookie)).filter(Boolean)) cookies.set(name, value);
        const next = response.headers.get('location');
        if (!next) return { url, html: await response.text() };
        url = new URL(next, url).href;
        fields = undefined;
      }
      throw new Error('leads from page to page without end');
    };
  }

  return {
    openfisca: async (id) => trimOpenFiscaParameter(await (await ask(SOURCES.openfisca.url(id))).json()),
    govuk: async (slug) => trimGovukContent(await (await ask(`${GOVUK_CONTENT_URL}${slug}`)).json()),
    pages: async (url) => trimOfficialPage(url, await (await ask(readableAddress(url))).text()),
    succession: (given, day) => askSuccession(post, given, day),
    usufruct: (given) => askUsufruct(post, given),
    estateValue: (given, day) => askEstateValue(visit(), given, day),
  };
}
