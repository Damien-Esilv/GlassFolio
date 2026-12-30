/**
 * The values that the app does not check itself (gifts, inheritance…), looked up on the official page that the registry
 * gives as their source (Epic E60 — TGLA-440). There is no list to keep: a value added to the registry with its source is
 * watched. Only the robot reads these pages: a browser may not read the French ones, and the British ones are many.
 */
import { FR_PARAMETER_MAP } from '../../../src/services/tax/registry/sources/openfisca.mjs';
import { britishFigures, figuresOf, frenchFigures } from './figures.mjs';
import { GOVUK_CONTENT_URL, govukFigures, trimGovukContent, UK_FIGURE_CHECKS } from './govuk.mjs';

const SHEET = /^https:\/\/www\.service-public\.gouv\.fr\/particuliers\/vosdroits\/(F\d+)$/;
/** The sheets of Service-Public, as published for other sites and programs */
const SHEETS_URL = 'https://lecomarquage.service-public.gouv.fr/vdd/3.4/part/xml/';
const GOVUK = 'https://www.gov.uk/';
/** A PDF, the contents page of a brochure, a site closed to programs */
const CLOSED = /\.pdf$|\/brochure\/|\/\/www\.legifrance\.gouv\.fr\//;

/** Where a program reads a page the registry cites, or null when none can. */
export function readableAddress(url) {
  const sheet = SHEET.exec(url)?.[1];
  if (sheet) return `${SHEETS_URL}${sheet}.xml`;
  if (url.startsWith(GOVUK)) return `${GOVUK_CONTENT_URL}${url.slice(GOVUK.length)}`;
  return CLOSED.test(url) ? null : url;
}

/** What is around the text: scripts and menus of a site; sources, contacts and links of a sheet */
const AROUND = /<(script|style|nav|header|footer|dc:[a-z]+|OuSAdresser|PourEnSavoirPlus|ServiceEnLigne|QuestionReponse|Reference|Abreviation|VoirAussi)\b[^>]*>[\s\S]*?<\/\1>/g;
const NAMED = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', euro: '€', eacute: 'é', egrave: 'è', agrave: 'à', ecirc: 'ê', ucirc: 'û' };

function textOf(raw) {
  return (raw.match(/<main[\s\S]*<\/main>/)?.[0] ?? raw)
    .replace(AROUND, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&([a-z]+);/gi, (_, name) => NAMED[name] ?? ' ');
}

/** The day of the last change its publisher calls important (a sheet), or of its version (the tax doctrine) */
function updatedAt(raw) {
  const version = /rel="canonical" href="[^"]*BOI-[A-Z0-9-]+-(\d{4})(\d{2})(\d{2})"/.exec(raw);
  return version ? version.slice(1).join('-') : /dateDerniereModificationImportante="(\d{4}-\d{2}-\d{2})/.exec(raw)?.[1] ?? null;
}

/** What the comparison keeps of a page. */
export function trimOfficialPage(url, raw) {
  if (url.startsWith(GOVUK)) return { url, ...govukFigures(trimGovukContent(JSON.parse(raw))) };
  const figures = figuresOf(textOf(raw));
  if (figures.length === 0) throw new Error('no figure on the page: another one came in its place, or its form changed');
  return { url, updatedAt: updatedAt(raw), figures };
}

/** By country: the values that the app checks itself, and how a page writes the others */
const COUNTRIES = {
  FR: { checked: new Set(FR_PARAMETER_MAP.map(({ path }) => path)), figures: frenchFigures },
  UK: { checked: new Set(UK_FIGURE_CHECKS.map(({ path }) => path)), figures: britishFigures },
};

/** Every value of an entry that the app does not check itself, with its source. A measure not published yet is on no page. */
function otherValues(entry) {
  const sources = new Map(entry.sources.map(({ id, sourceUrl }) => [id, sourceUrl]));
  const found = [];
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object' || node.period?.pending) return;
    if (node.sourceId) found.push({ path: path.join('.'), param: node, url: sources.get(node.sourceId) });
    else for (const [key, child] of Object.entries(node)) walk(child, [...path, key]);
  };
  walk(entry.params, []);
  return found.filter(({ path }) => !COUNTRIES[entry.countryCode].checked.has(path));
}

/** The values to look for, each on its page. */
export const officialPagesOf = (entry) => otherValues(entry).filter(({ url }) => readableAddress(url)).map(({ path, param, url }) => ({ path, url, figures: COUNTRIES[entry.countryCode].figures(param) }));

/** The values whose source no program can read. */
export const onlyByHand = (entry) => otherValues(entry).filter(({ url }) => !readableAddress(url)).map(({ path }) => path);

/** Values that their page no longer has. `pages` maps an address to its trimmed page; one that was not read is skipped. */
export function compareWithOfficialPages(entry, pages) {
  return officialPagesOf(entry).filter(({ url }) => pages.has(url)).flatMap(({ path, url, figures }) => {
    const page = pages.get(url);
    const missing = figures.filter((figure) => !page.figures.includes(figure));
    return missing.length === 0 ? [] : [{ country: entry.countryCode, taxYear: entry.taxYear, path, registry: missing.join(', '), official: 'not on the page', officialSource: url, officialCheckedUpTo: page.updatedAt }];
  });
}
