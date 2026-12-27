/**
 * What proves a French return (TGLA-403). The administration can ask until the end of the third year after the income
 * year (LPF, art. L169); the books of a furnished let at actual costs are kept six years (LPF, art. L102 B).
 */
import type { RecordFacts, RecordsSpec } from '../../records/records';

const CHECK_YEARS = 3;
const BOOKS_YEARS = 6;
const endOf = (years: number) => (taxYear: string): string => `${Number(taxYear) + years}-12-31`;

const works = ({ context }: RecordFacts, ...natures: Array<'student_job' | 'apprenticeship' | 'internship'>): boolean =>
    context.earnedIncome.people.some(({ byNature }) => natures.some(nature => byNature[nature] > 0));
const propertiesOf = ({ context }: RecordFacts, bare: boolean): string[] => context.rentals.filter(({ kind }) => (kind === 'unfurnished') === bare).map(({ name }) => name);
const expected = ({ declaration }: RecordFacts, kind: string): string[] => declaration.documents.filter(item => item.kind === kind).flatMap(({ name }) => (name ? [name] : []));
const actualCosts = ({ declaration }: RecordFacts): boolean => declaration.choices.some(({ id, chosen }) => id.split(':')[0] === 'furnished' && chosen === 'real');
const sells = ({ context }: RecordFacts, section: string): boolean => context.report.sections.some(({ id, lines }) => id === section && lines.length > 0);

export const frRecords: RecordsSpec = {
    until: { standard: endOf(CHECK_YEARS), business: endOf(BOOKS_YEARS) },
    officialUrl: 'https://www.economie.gouv.fr/particuliers/mes-droits-conso/bien-consommer/quels-sont-les-delais-de-conservation-de-vos-papiers-personnels',
    rules: [
        { id: 'frNotice', term: 'standard', applies: () => true },
        { id: 'frPayslips', term: 'standard', applies: facts => facts.declares('salaries') || facts.context.earnedIncome.byKind.salary > 0 },
        { id: 'frEnrolment', term: 'standard', applies: facts => works(facts, 'student_job') },
        { id: 'frTraining', term: 'standard', applies: facts => works(facts, 'apprenticeship', 'internship') },
        { id: 'frBenefits', term: 'standard', applies: facts => facts.declares('unemployment_benefits', 'pensions', 'disability_pensions', 'life_annuity') },
        { id: 'frExpenses', term: 'standard', applies: facts => facts.declares('actual_expenses') },
        { id: 'frStatements', term: 'standard', applies: facts => expected(facts, 'fr_ifu').length > 0 || facts.declares('dividends_with_allowance', 'other_investment_income', 'life_insurance_income'), names: facts => expected(facts, 'fr_ifu') },
        { id: 'frPurchases', term: 'sale', applies: facts => facts.declares('securities_net', 'pea_early_gain') || facts.context.accounts.some(({ wrapper }) => wrapper === 'CTO') },
        { id: 'frCrypto', term: 'sale', applies: facts => facts.declares('crypto_net') || sells(facts, 'crypto') },
        { id: 'frForeignAccounts', term: 'standard', applies: facts => facts.declares('foreign_accounts', 'foreign_contracts') },
        { id: 'frLosses', term: 'losses', applies: ({ context }) => context.report.carryforwards.some(({ amount }) => amount > 0) },
        { id: 'frRental', term: 'standard', applies: facts => propertiesOf(facts, true).length > 0 || facts.declares('micro_property_income', 'property_income', 'property_deficit'), names: facts => propertiesOf(facts, true) },
        {
            id: 'frFurnished', applies: facts => propertiesOf(facts, false).length > 0 || facts.declares('furnished'), names: facts => propertiesOf(facts, false),
            // The scheme sets the period, not the profit: depreciation often leaves none to declare
            term: facts => (actualCosts(facts) || facts.declares('furnished_real') ? 'business' : 'standard'),
        },
        { id: 'frScpi', term: 'standard', applies: facts => expected(facts, 'fr_scpi_statement').length > 0 || facts.declares('company_gross_income'), names: facts => expected(facts, 'fr_scpi_statement') },
        { id: 'frDonations', term: 'standard', applies: facts => facts.declares('donations', 'aid_donations') },
        { id: 'frHomeServices', term: 'standard', applies: facts => facts.declares('home_services') },
        { id: 'frChildcare', term: 'standard', applies: facts => facts.declares('childcare') },
        { id: 'frSchooling', term: 'standard', applies: facts => facts.declares('lower_secondary', 'upper_secondary', 'higher_education') },
        { id: 'frRetirement', term: 'standard', applies: facts => facts.declares('retirement_savings') },
        { id: 'frSupport', term: 'standard', applies: facts => facts.declares('support_adult_child', 'support_other', 'divorce_settlement') },
        { id: 'frUnion', term: 'standard', applies: facts => facts.declares('union_dues') },
    ],
};
