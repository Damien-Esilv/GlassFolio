/**
 * United Kingdom: check the registry against the GOV.UK guidance pages (Epic E55 — TGLA-353). The figures are looked up
 * by src/services/tax/registry/sources/govuk.mjs, shared with the app; here, a page whose text changed (its fingerprint)
 * is listed for review too, even if every figure is still there.
 */
import { createHash } from 'node:crypto';
import { missingFigures, pageText, UK_PAGES } from '../../../src/services/tax/registry/sources/govuk.mjs';

export * from '../../../src/services/tax/registry/sources/govuk.mjs';

export function pageFingerprint(page) {
  return createHash('sha256').update(pageText(page)).digest('hex');
}

/** The UK entry whose tax year contains `todayIso`. */
export function currentUkEntry(entries, todayIso) {
  const day = todayIso.slice(0, 10);
  return entries.find((entry) => entry.countryCode === 'UK' && entry.period.start <= day && day <= entry.period.end) ?? null;
}

/**
 * Missing figures and changed pages. `fetchPage(slug)` returns a trimmed page; `fingerprints` maps a slug to the
 * fingerprint recorded at the last review.
 */
export async function compareWithGovuk(entries, fetchPage, fingerprints, todayIso) {
  const entry = currentUkEntry(entries, todayIso);
  const pages = new Map();
  for (const slug of UK_PAGES) pages.set(slug, await fetchPage(slug));
  const differences = entry
    ? missingFigures(entry.params, pages).map(({ path, page, expected, updatedAt }) => ({
        country: 'UK', taxYear: entry.taxYear, path, registry: expected, official: null, officialSource: `https://www.gov.uk/${page}`, officialCheckedUpTo: updatedAt,
      }))
    : [];
  const changedPages = [];
  const nextFingerprints = {};
  for (const slug of UK_PAGES) {
    const fingerprint = pageFingerprint(pages.get(slug));
    nextFingerprints[slug] = fingerprint;
    if (fingerprints[slug] !== fingerprint) changedPages.push({ page: slug, url: `https://www.gov.uk/${slug}`, updatedAt: pages.get(slug)?.public_updated_at ?? null });
  }
  return { currentTaxYear: entry?.taxYear ?? null, differences, changedPages, fingerprints: nextFingerprints };
}
