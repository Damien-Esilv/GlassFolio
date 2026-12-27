/**
 * United Kingdom: the figures of the registry looked up on the GOV.UK guidance pages, through the GOV.UK Content API
 * (Epics E55, E59 — TGLA-353, TGLA-393). Read by the weekly robot (scripts/tax-registry) and by the app itself, on each
 * user's machine (registry/rateCheck.ts). The pages state the current tax year's figures in prose: every figure of the
 * registry must still appear on its page (£3,000, 18%…); what replaces a missing one is for a person to read.
 */
import { readPath } from './openfisca.mjs';

export const GOVUK_CONTENT_URL = 'https://www.gov.uk/api/content/';

const pounds = (/** @type {number} */ amount) => `£${amount.toLocaleString('en-GB')}`;
const percent = (/** @type {number} */ rate) => `${Number((rate * 100).toFixed(2))}%`;
const lastRate = (/** @type {Array<{ rate: number }>} */ schedule) => schedule[schedule.length - 1].rate;

/** Registry value → GOV.UK page and the text it must contain. @type {ReadonlyArray<{ path: string, page: string, text: (params: any) => string }>} */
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
  { path: 'incomeTax.blindPersonsAllowance', page: 'blind-persons-allowance', text: (p) => pounds(p.incomeTax.blindPersonsAllowance.value) },
  // The page counts from zero income: the registry's bands come after the Personal Allowance
  { path: 'scottishIncomeTax.brackets', page: 'scottish-income-tax', text: (p) => pounds(p.incomeTax.personalAllowance.value + p.scottishIncomeTax.brackets.value[1].from) },
  { path: 'nationalInsurance.lowerProfitsLimit', page: 'self-employed-national-insurance-rates', text: (p) => pounds(p.nationalInsurance.lowerProfitsLimit.value) },
  { path: 'nationalInsurance.upperProfitsLimit', page: 'self-employed-national-insurance-rates', text: (p) => pounds(p.nationalInsurance.upperProfitsLimit.value) },
  { path: 'nationalInsurance.smallProfitsThreshold', page: 'self-employed-national-insurance-rates', text: (p) => pounds(p.nationalInsurance.smallProfitsThreshold.value) },
  { path: 'nationalInsurance.mainRate', page: 'self-employed-national-insurance-rates', text: (p) => percent(p.nationalInsurance.mainRate.value) },
  { path: 'nationalInsurance.upperRate', page: 'self-employed-national-insurance-rates', text: (p) => percent(p.nationalInsurance.upperRate.value) },
  { path: 'nationalInsurance.class2Weekly', page: 'self-employed-national-insurance-rates', text: (p) => `£${p.nationalInsurance.class2Weekly.value.toFixed(2)}` },
  { path: 'studentLoan.plan1', page: 'repaying-your-student-loan', text: (p) => pounds(p.studentLoan.plan1.value) },
  { path: 'studentLoan.plan2', page: 'repaying-your-student-loan', text: (p) => pounds(p.studentLoan.plan2.value) },
  { path: 'studentLoan.plan4', page: 'repaying-your-student-loan', text: (p) => pounds(p.studentLoan.plan4.value) },
  { path: 'studentLoan.plan5', page: 'repaying-your-student-loan', text: (p) => pounds(p.studentLoan.plan5.value) },
  { path: 'studentLoan.postgraduate', page: 'repaying-your-student-loan', text: (p) => pounds(p.studentLoan.postgraduate.value) },
  { path: 'studentLoan.rate', page: 'repaying-your-student-loan', text: (p) => percent(p.studentLoan.rate.value) },
  { path: 'studentLoan.postgraduateRate', page: 'repaying-your-student-loan', text: (p) => percent(p.studentLoan.postgraduateRate.value) },
  { path: 'selfEmployment.mainPoolRate', page: 'work-out-capital-allowances', text: (p) => percent(p.selfEmployment.mainPoolRate.value) },
  { path: 'selfEmployment.specialPoolRate', page: 'work-out-capital-allowances', text: (p) => percent(p.selfEmployment.specialPoolRate.value) },
  { path: 'selfEmployment.smallPool', page: 'work-out-capital-allowances', text: (p) => pounds(p.selfEmployment.smallPool.value) },
]);

export const UK_PAGES = Object.freeze([...new Set(UK_FIGURE_CHECKS.map((check) => check.page))].sort());

/** The part of a Content API answer the check reads (title, update date and body of each part). */
export function trimGovukContent(/** @type {any} */ raw) {
  const details = raw.details ?? {};
  return {
    base_path: raw.base_path,
    public_updated_at: raw.public_updated_at ?? null,
    ...(Array.isArray(details.parts)
      ? { parts: details.parts.map((/** @type {any} */ part) => ({ slug: part.slug, title: part.title, body: typeof part.body === 'string' ? part.body : '' })) }
      : { body: typeof details.body === 'string' ? details.body : '' }),
  };
}

/** @type {Record<string, string>} */
const ENTITIES = { '&pound;': '£', '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&ndash;': '–', '&mdash;': '—' };

/** The readable text of a trimmed page: tags dropped, entities decoded, spaces collapsed. */
export function pageText(/** @type {any} */ page) {
  const html = page.parts ? page.parts.map((/** @type {any} */ part) => `${part.title}\n${part.body}`).join('\n') : page.body ?? '';
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, (entity) => ENTITIES[entity] ?? ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Values whose figure is no longer written on its page. `pages` maps a slug to its trimmed page; one not read is skipped. */
export function missingFigures(/** @type {any} */ params, /** @type {Map<string, any>} */ pages) {
  return UK_FIGURE_CHECKS.filter((check) => pages.has(check.page) && readPath(params, check.path)).flatMap((check) => {
    const expected = check.text(params);
    const page = pages.get(check.page);
    return pageText(page).includes(expected) ? [] : [{ path: check.path, page: check.page, expected, updatedAt: page.public_updated_at ?? null }];
  });
}
