/**
 * United Kingdom: check the registry against the GOV.UK guidance pages (Epic E55 — TGLA-353). The figures are looked up
 * by src/services/tax/registry/sources/govuk.mjs, shared with the app.
 */
import { missingFigures, pageText } from '../../../src/services/tax/registry/sources/govuk.mjs';
import { figuresOf } from './figures.mjs';

export * from '../../../src/services/tax/registry/sources/govuk.mjs';

/** Figures of an entry that their page no longer has. `pages` maps a slug to its trimmed page; one that was not read is skipped. */
export const compareWithGovuk = (entry, pages) => missingFigures(entry.params, pages).map(({ path, page, expected, updatedAt }) => ({
  country: 'UK', taxYear: entry.taxYear, path, registry: expected, official: 'not on the page', officialSource: `https://www.gov.uk/${page}`, officialCheckedUpTo: updatedAt,
}));

/** What moves on a page: the day of its last important change, and its figures. */
export const govukFigures = (page) => ({ updatedAt: page.public_updated_at?.slice(0, 10) ?? null, figures: figuresOf(pageText(page)) });
