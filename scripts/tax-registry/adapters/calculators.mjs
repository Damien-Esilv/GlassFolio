/**
 * The calculators of the State, asked invented cases again (Epic E60 — TGLA-440). They are made for people, not for programs:
 * each error says what changed in them, for the app leads its users to the same questions.
 */
import { ESTATE_CHECKER, ESTATE_QUESTIONS, SUCCESSION_CALCULATOR, successionFields, USUFRUCT_CALCULATOR, usufructFields } from '../../../src/services/tax/registry/sources/simulators.mjs';

const CHANGED = 'did not take the answers of the app: its form changed';

const hiddenFields = (html) => Object.fromEntries([...html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]));
/** « 8 194,00 » */
const euros = (text) => Number(text.replace(/\s/g, '').replace(',', '.'));

/** The tax of one heir. `post(url, fields)` gives the page shown once the form is sent. */
export async function askSuccession(post, { heir, disabled = false, amount }, day) {
  const sent = successionFields({ heir, disabled, amount, day });
  const said = hiddenFields(await post(SUCCESSION_CALCULATOR, sent));
  // It repeats the answers it took: without them, its result is about nobody
  const understood = said.step === '2' && said.liensParenteDirect?.trim() === sent.liensParenteDirect.trim() && euros(said.montantActifSuccessoral ?? '') === amount;
  if (!understood || said.DroitsSuccessionDefinitifs === undefined) throw new Error(CHANGED);
  // Nothing at all for who pays nothing
  return euros(said.DroitsSuccessionDefinitifs);
}

/** The value of a usufruct. */
export async function askUsufruct(post, { age, value }) {
  const { valeurUsufruit } = hiddenFields(await post(USUFRUCT_CALCULATOR, usufructFields({ age, value })));
  if (!valeurUsufruit) throw new Error(CHANGED);
  return euros(valeurUsufruit);
}

const YES = '0';
const NO = '1';
const LONGEST_WALK = 60;
/** Each page it may show, in order, with what the app knows of it */
const PAGES = ESTATE_QUESTIONS.flatMap((question) => [question.first, question.page].filter(Boolean).map((path) => ({ path, question })));

function answerTo({ path, question: { key, say } }, estate, day) {
  if (key === 'day') {
    const [year, month, date] = day.split('-').map(Number);
    return { day: date, month, year };
  }
  if (!path.startsWith('question/')) return estate[key] ?? 0;
  if (key === 'partner') return estate.allToPartner ? YES : NO;
  return say === 'yes' && estate[key] > 0 ? YES : NO;
}

/** The value HMRC finds for an estate. `browse(url, fields)` follows the site and gives the page it ends on, `{ url, html }`. */
export async function askEstateValue(browse, estate, day) {
  await browse(ESTATE_CHECKER);
  let page = await browse(`${ESTATE_CHECKER}/${PAGES[0].path}`);
  const asked = [];
  for (let step = 0; step < LONGEST_WALK; step += 1) {
    const path = page.url.slice(ESTATE_CHECKER.length + 1);
    const main = /<main[\s\S]*<\/main>/.exec(page.html)?.[0] ?? '';
    if (path.startsWith('outcome/')) {
      const result = /result is £([\d,]+)/.exec(main.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))?.[1];
      if (!result) break;
      const forgotten = PAGES.find(({ path: known, question: { key } }) => known === ESTATE_QUESTIONS.find((question) => question.key === key)?.page && estate[key] > 0 && !asked.includes(known));
      if (forgotten) throw new Error(`no longer asks ${forgotten.path}`);
      return Number(result.replaceAll(',', ''));
    }
    const form = /<form[^>]*action="([^"]*)"[^>]*>([\s\S]*?)<\/form>/.exec(main);
    if (!form) {
      // The summary at the end of a part: its last link goes on
      const next = [...main.matchAll(/href="([^"]*)"/g)].map(([, link]) => link).filter((link) => new URL(link, ESTATE_CHECKER).href.startsWith(`${ESTATE_CHECKER}/`)).at(-1);
      if (!next) break;
      page = await browse(new URL(next, ESTATE_CHECKER).href);
      continue;
    }
    const place = PAGES.findIndex((known) => known.path === path);
    if (place < 0) throw new Error(`asks a question the app does not know: ${path}`);
    if (asked.length > 0 && place <= PAGES.findIndex((known) => known.path === asked.at(-1))) throw new Error(`asks ${path} after ${asked.at(-1)}: the app gives its answers in another order`);
    asked.push(path);
    const names = [...form[2].matchAll(/<input[^>]*\sname="([^"]*)"/g)].map(([, name]) => name);
    const csrfToken = /name="csrfToken" value="([^"]*)"/.exec(form[2])?.[1] ?? '';
    const answer = answerTo(PAGES[place], estate, day);
    const fields = typeof answer === 'object' ? answer : { [names.find((name) => name !== 'csrfToken')]: answer };
    page = await browse(new URL(form[1], ESTATE_CHECKER).href, { csrfToken, ...Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, String(value)])) });
  }
  throw new Error(`ends with no result, on ${page.url}`);
}
