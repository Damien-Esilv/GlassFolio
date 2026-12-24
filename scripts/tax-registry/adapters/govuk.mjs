/**
 * United Kingdom: check the registry against the GOV.UK guidance pages, through the GOV.UK Content API
 * (Epic E55 — TGLA-353). The pages state the current tax year's figures in prose, so the check is twofold:
 *   - every figure of the current registry entry must still appear on its page (£3,000, 18%…);
 *   - a page whose text changed (its fingerprint) is listed for review, even if every figure is still there.
 */
import { createHash } from 'node:crypto';

export const GOVUK_CONTENT_URL = 'https://www.gov.uk/api/content/';

const pounds = (amount) => `£${amount.toLocaleString('en-GB')}`;
const percent = (rate) => `${Number((rate * 100).toFixed(2))}%`;
const lastRate = (schedule) => schedule[schedule.length - 1].rate;

/** Registry value → GOV.UK page and the text it must contain. */
export const UK_FIGURE_CHECKS = Object.freeze([
  { path: 'incomeTax.personalAllowance', page: 'income-tax-rates', text: (p) => pounds(p.incomeTax.personalAllowance.value) },
  { path: 'incomeTax.basicRateBand', page: 'income-tax-rates', text: (p) => pounds(p.incomeTax.personalAllowance.value + p.incomeTax.basicRateBand.value) },
  { path: 'incomeTax.additionalRateThreshold', page: 'income-tax-rates', text: (p) => pounds(p.incomeTax.additionalRateThreshold.value) },
  { path: 'incomeTax.basicRate', page: 'income-tax-rates', text: (p) => percent(p.incomeTax.basicRate.value) },
  { path: 'incomeTax.higherRate', page: 'income-tax-rates', text: (p) => percent(p.incomeTax.higherRate.value) },
  { path: 'incomeTax.additionalRate', page: 'income-tax-rates', text: (p) => percent(p.incomeTax.additionalRate.value) },
  { path: 'capitalGains.annualExemptAmount', page: 'capital-gains-tax', text: (p) => pounds(p.capitalGains.annualExemptAmount.value) },
  { path: 'capitalGains.basicRate', page: 'capital-gains-tax', text: (p) => percent(lastRate(p.capitalGains.basicRate.value)) },
  { path: 'capitalGains.higherRate', page: 'capital-gains-tax', text: (p) => percent(lastRate(p.capitalGains.higherRate.value)) },
  { path: 'chattels.exemption', page: 'capital-gains-tax-personal-possessions', text: (p) => pounds(p.chattels.exemption.value) },
  { path: 'dividends.allowance', page: 'tax-on-dividends', text: (p) => pounds(p.dividends.allowance.value) },
  { path: 'dividends.ordinaryRate', page: 'tax-on-dividends', text: (p) => percent(p.dividends.ordinaryRate.value) },
  { path: 'dividends.upperRate', page: 'tax-on-dividends', text: (p) => percent(p.dividends.upperRate.value) },
  { path: 'dividends.additionalRate', page: 'tax-on-dividends', text: (p) => percent(p.dividends.additionalRate.value) },
  { path: 'savings.personalSavingsAllowanceBasic', page: 'apply-tax-free-interest-on-savings', text: (p) => pounds(p.savings.personalSavingsAllowanceBasic.value) },
  { path: 'savings.personalSavingsAllowanceHigher', page: 'apply-tax-free-interest-on-savings', text: (p) => pounds(p.savings.personalSavingsAllowanceHigher.value) },
  { path: 'savings.startingRateBand', page: 'apply-tax-free-interest-on-savings', text: (p) => pounds(p.savings.startingRateBand.value) },
  { path: 'isa.annualAllowance', page: 'individual-savings-accounts', text: (p) => pounds(p.isa.annualAllowance.value) },
  { path: 'isa.lifetimeIsaAllowance', page: 'lifetime-isa', text: (p) => pounds(p.isa.lifetimeIsaAllowance.value) },
  { path: 'marriageAllowance.transfer', page: 'marriage-allowance', text: (p) => pounds(p.marriageAllowance.transfer.value) },
  { path: 'childBenefitCharge.threshold', page: 'child-benefit-tax-charge', text: (p) => pounds(p.childBenefitCharge.threshold.value) },
  { path: 'childBenefitCharge.fullChargeFrom', page: 'child-benefit-tax-charge', text: (p) => pounds(p.childBenefitCharge.fullChargeFrom.value) },
  { path: 'childBenefitCharge.eldestWeekly', page: 'child-benefit', text: (p) => `£${p.childBenefitCharge.eldestWeekly.value.toFixed(2)}` },
  { path: 'childBenefitCharge.otherWeekly', page: 'child-benefit', text: (p) => `£${p.childBenefitCharge.otherWeekly.value.toFixed(2)}` },
]);

export const UK_PAGES = Object.freeze([...new Set(UK_FIGURE_CHECKS.map((check) => check.page))].sort());

/** The part of a Content API answer the check reads (title, update date and body of each part). */
export function trimGovukContent(raw) {
  const details = raw.details ?? {};
  return {
    base_path: raw.base_path,
    public_updated_at: raw.public_updated_at ?? null,
    ...(Array.isArray(details.parts)
      ? { parts: details.parts.map((part) => ({ slug: part.slug, title: part.title, body: typeof part.body === 'string' ? part.body : '' })) }
      : { body: typeof details.body === 'string' ? details.body : '' }),
  };
}

const ENTITIES = { '&pound;': '£', '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&ndash;': '–', '&mdash;': '—' };

/** The readable text of a trimmed page: tags dropped, entities decoded, spaces collapsed. */
export function pageText(page) {
  const html = page.parts ? page.parts.map((part) => `${part.title}\n${part.body}`).join('\n') : page.body ?? '';
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, (entity) => ENTITIES[entity] ?? ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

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
  const differences = [];
  if (entry) {
    for (const check of UK_FIGURE_CHECKS) {
      const expected = check.text(entry.params);
      const text = pageText(pages.get(check.page));
      if (!text.includes(expected)) {
        differences.push({
          country: 'UK',
          taxYear: entry.taxYear,
          path: check.path,
          registry: expected,
          official: null,
          officialSource: `https://www.gov.uk/${check.page}`,
          officialCheckedUpTo: pages.get(check.page)?.public_updated_at ?? null,
        });
      }
    }
  }
  const changedPages = [];
  const nextFingerprints = {};
  for (const slug of UK_PAGES) {
    const fingerprint = pageFingerprint(pages.get(slug));
    nextFingerprints[slug] = fingerprint;
    if (fingerprints[slug] !== fingerprint) changedPages.push({ page: slug, url: `https://www.gov.uk/${slug}`, updatedAt: pages.get(slug)?.public_updated_at ?? null });
  }
  return { currentTaxYear: entry?.taxYear ?? null, differences, changedPages, fingerprints: nextFingerprints };
}
