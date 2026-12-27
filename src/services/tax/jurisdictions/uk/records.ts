/**
 * What proves a British return (TGLA-403). Records are kept until the 31 January after the filing deadline (22 months
 * after the tax year), five years after the deadline for someone who lets property.
 */
import { taxYearWindow } from '../../core/taxYear';
import type { RecordsSpec } from '../../records/records';

const BUSINESS_YEARS = 5;
/** 31 January, `years` after the one the return is due on */
const january = (years: number) => (taxYear: string): string => `${Number((taxYearWindow('UK', taxYear)?.end ?? taxYear).slice(0, 4)) + 1 + years}-01-31`;

export const ukRecords: RecordsSpec = {
    until: { standard: january(1), business: january(BUSINESS_YEARS) },
    officialUrl: 'https://www.gov.uk/keeping-your-pay-tax-records/how-long-to-keep-your-records',
    rules: [
        { id: 'ukCalculation', term: 'standard', applies: () => true },
        { id: 'ukP60', term: 'standard', applies: facts => facts.declares('employment_pay') || facts.context.earnedIncome.byKind.salary > 0 },
        { id: 'ukWorkExpenses', term: 'standard', applies: facts => facts.declares('employment_travel_expenses', 'employment_professional_fees', 'employment_other_expenses', 'employment_fixed_deductions') },
        { id: 'ukPensions', term: 'standard', applies: facts => facts.declares('state_pension', 'other_pensions', 'jobseekers_allowance') },
        { id: 'ukInterest', term: 'standard', applies: facts => facts.declares('uk_interest', 'foreign_interest') },
        { id: 'ukDividends', term: 'standard', applies: facts => facts.declares('uk_dividends', 'other_dividends', 'foreign_dividends') },
        { id: 'ukShares', term: 'sale', applies: facts => facts.declares('listed', 'unlisted') || facts.context.accounts.some(({ wrapper }) => wrapper === 'GIA') },
        { id: 'ukCrypto', term: 'sale', applies: facts => facts.declares('crypto') },
        { id: 'ukOtherSales', term: 'standard', applies: facts => facts.declares('other_disposals') },
        { id: 'ukLosses', term: 'losses', applies: facts => facts.declares('losses_carried_forward') || facts.context.report.carryforwards.some(({ amount }) => amount > 0) },
        { id: 'ukProperty', term: 'business', applies: facts => facts.context.rentals.length > 0 || facts.declares('property_income'), names: ({ context }) => context.rentals.map(({ name }) => name) },
        { id: 'ukPensionPayments', term: 'standard', applies: facts => facts.declares('pension_payments_relief_at_source') },
        { id: 'ukGiftAid', term: 'standard', applies: facts => facts.declares('gift_aid_payments') },
        { id: 'ukChildBenefit', term: 'standard', applies: facts => facts.declares('child_benefit_received') },
    ],
};
