/**
 * United Kingdom: the figures of the registry looked up on the GOV.UK guidance pages, through the GOV.UK Content API
 * (Epics E55, E59 — TGLA-353, TGLA-393). Read by the weekly robot (scripts/tax-registry) and by the app itself, on each
 * user's machine (registry/taxRateService.ts). The pages state the current tax year's figures in prose: every figure of the
 * registry must still appear on its page (£3,000, 18%…); what replaces a missing one is for a person to read.
 */
import { readPath } from './openfisca.mjs';

export const GOVUK_CONTENT_URL = 'https://www.gov.uk/api/content/';

const pounds = (/** @type {number} */ amount) => `£${amount.toLocaleString('en-GB')}`;
const millions = (/** @type {number} */ amount) => `£${amount / 1_000_000} million`;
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
  { path: 'incomeTax.allowanceTaperThreshold', page: 'income-tax-rates', text: (p) => `above ${pounds(p.incomeTax.allowanceTaperThreshold.value)}` },
  { path: 'capitalGains.annualExemptAmount', page: 'capital-gains-tax', text: (p) => pounds(p.capitalGains.annualExemptAmount.value) },
  { path: 'capitalGains.basicRate', page: 'capital-gains-tax', text: (p) => percent(lastRate(p.capitalGains.basicRate.value)) },
  { path: 'capitalGains.higherRate', page: 'capital-gains-tax', text: (p) => percent(lastRate(p.capitalGains.higherRate.value)) },
  { path: 'capitalGains.lossClaimYears', page: 'capital-gains-tax', text: (p) => `up to ${p.capitalGains.lossClaimYears.value} years after` },
  { path: 'property.residentialReportingDays', page: 'capital-gains-tax', text: (p) => `Within ${p.property.residentialReportingDays.value} days` },
  { path: 'chattels.exemption', page: 'capital-gains-tax-personal-possessions', text: (p) => pounds(p.chattels.exemption.value) },
  { path: 'dividends.allowance', page: 'tax-on-dividends', text: (p) => pounds(p.dividends.allowance.value) },
  { path: 'dividends.ordinaryRate', page: 'tax-on-dividends', text: (p) => percent(p.dividends.ordinaryRate.value) },
  { path: 'dividends.upperRate', page: 'tax-on-dividends', text: (p) => percent(p.dividends.upperRate.value) },
  { path: 'dividends.additionalRate', page: 'tax-on-dividends', text: (p) => percent(p.dividends.additionalRate.value) },
  { path: 'savings.personalSavingsAllowanceBasic', page: 'apply-tax-free-interest-on-savings', text: (p) => pounds(p.savings.personalSavingsAllowanceBasic.value) },
  { path: 'savings.personalSavingsAllowanceHigher', page: 'apply-tax-free-interest-on-savings', text: (p) => pounds(p.savings.personalSavingsAllowanceHigher.value) },
  { path: 'savings.startingRateBand', page: 'apply-tax-free-interest-on-savings', text: (p) => pounds(p.savings.startingRateBand.value) },
  { path: 'isa.annualAllowance', page: 'individual-savings-accounts', text: (p) => pounds(p.isa.annualAllowance.value) },
  { path: 'isa.keptAfterDeath', page: 'individual-savings-accounts', text: (p) => `${p.isa.keptAfterDeath.value} years` },
  { path: 'pension.taxedAfterDeathFromAge', page: 'tax-on-pension-death-benefits', text: (p) => `${p.pension.taxedAfterDeathFromAge.value} or over` },
  { path: 'isa.juniorAllowance', page: 'junior-individual-savings-accounts', text: (p) => pounds(p.isa.juniorAllowance.value) },
  { path: 'isa.lifetimeIsaAllowance', page: 'lifetime-isa', text: (p) => pounds(p.isa.lifetimeIsaAllowance.value) },
  { path: 'isa.lifetimeIsaBonus', page: 'lifetime-isa', text: (p) => `${percent(p.isa.lifetimeIsaBonus.value)} bonus` },
  { path: 'marriageAllowance.transfer', page: 'marriage-allowance', text: (p) => pounds(p.marriageAllowance.transfer.value) },
  { path: 'childBenefitCharge.threshold', page: 'child-benefit-tax-charge', text: (p) => pounds(p.childBenefitCharge.threshold.value) },
  { path: 'childBenefitCharge.fullChargeFrom', page: 'child-benefit-tax-charge', text: (p) => pounds(p.childBenefitCharge.fullChargeFrom.value) },
  ...['stepAmount', 'stepRate'].map((step) => ({
    path: `childBenefitCharge.${step}`, page: 'child-benefit-tax-charge', text: (/** @type {any} */ p) => `${percent(p.childBenefitCharge.stepRate.value)} of your Child Benefit for every ${pounds(p.childBenefitCharge.stepAmount.value)}`,
  })),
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
  { path: 'gifts.estateThreshold', page: 'inheritance-tax', text: (p) => pounds(p.gifts.estateThreshold.value) },
  { path: 'gifts.estateRate', page: 'inheritance-tax', text: (p) => percent(p.gifts.estateRate.value) },
  { path: 'gifts.forgottenAfter', page: 'inheritance-tax', text: (p) => `die within ${p.gifts.forgottenAfter.value} years` },
  // The page gives the threshold with the home band in it
  { path: 'estates.residenceBand', page: 'inheritance-tax', text: (p) => pounds(p.gifts.estateThreshold.value + p.estates.residenceBand.value) },
  { path: 'estates.residenceTaperAbove', page: 'inheritance-tax', text: (p) => millions(p.estates.residenceTaperAbove.value) },
  { path: 'estates.charityRate', page: 'inheritance-tax', text: (p) => percent(p.estates.charityRate.value) },
  { path: 'estates.charityShare', page: 'inheritance-tax', text: (p) => `${percent(p.estates.charityShare.value)} or more` },
  { path: 'estates.annualExemption', page: 'inheritance-tax', text: (p) => pounds(p.estates.annualExemption.value) },
  { path: 'estates.smallGift', page: 'inheritance-tax', text: (p) => `up to ${pounds(p.estates.smallGift.value)}` },
  { path: 'estates.weddingChild', page: 'inheritance-tax', text: (p) => `${pounds(p.estates.weddingChild.value)} to a child` },
  { path: 'estates.weddingGrandchild', page: 'inheritance-tax', text: (p) => `${pounds(p.estates.weddingGrandchild.value)} to a grandchild` },
  { path: 'estates.weddingOther', page: 'inheritance-tax', text: (p) => `${pounds(p.estates.weddingOther.value)} to any other person` },
  { path: 'estates.giftTaper', page: 'inheritance-tax', text: (p) => percent(p.estates.giftTaper.value[1].rate) },
  { path: 'estates.fullReliefCap', page: 'business-relief-inheritance-tax', text: (p) => millions(p.estates.fullReliefCap.value) },
  { path: 'estates.reliefAboveCap', page: 'business-relief-inheritance-tax', text: (p) => percent(p.estates.reliefAboveCap.value) },
  { path: 'estates.marketSharesRelief', page: 'business-relief-inheritance-tax', text: (p) => `${percent(p.estates.marketSharesRelief.value)} Business Relief on` },
  { path: 'estates.reliefHeldFor', page: 'business-relief-inheritance-tax', text: (p) => `at least ${p.estates.reliefHeldFor.value} years` },
  { path: 'estates.letLandHeldFor', page: 'guidance/agricultural-relief-on-inheritance-tax', text: (p) => `${p.estates.letLandHeldFor.value} years if occupied by someone else` },
  { path: 'afterDeath.sharesLossWithin', page: 'government/publications/inheritance-tax-claim-for-relief-loss-on-sale-of-shares-iht35', text: (p) => `within ${p.afterDeath.sharesLossWithin.value} months` },
  { path: 'afterDeath.landLossWithin', page: 'government/publications/inheritance-tax-claim-for-relief-loss-on-sale-of-land-iht38', text: (p) => `within ${p.afterDeath.landLossWithin.value} years` },
  { path: 'estates.spouseLegacy', page: 'hmrc-internal-manuals/inheritance-tax-manual/ihtm12122', text: (p) => pounds(p.estates.spouseLegacy.value) },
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
