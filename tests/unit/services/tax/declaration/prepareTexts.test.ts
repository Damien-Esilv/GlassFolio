/** Every key the engines of « Prepare my return » write has its text, in both languages (TGLA-384). */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../../../../locales/en/tax.json';
import fr from '../../../../../locales/fr/tax.json';
import { BUSINESS_FIELD_GROUPS, BUSINESS_FIELDS, BUSINESS_FLAGS, BUSINESS_KINDS } from '../../../../../src/services/tax/business/businessYear';
import { DECLARATION_STEPS } from '../../../../../src/services/tax/declaration/declaration';
import { DEPENDANT_CARES, HOUSEHOLD_STATUSES, RESIDENCE_STATUSES, SCHOOLING_LEVELS } from '../../../../../src/services/tax/household/household';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { listRegistryTaxYears } from '../../../../../src/services/tax/registry/loadRegistry';
import { RENTAL_FIELDS, RENTAL_KINDS } from '../../../../../src/services/tax/rental/rentalYear';
import { GIVER_TIES, SOLD_GOODS, WINDFALL_KINDS } from '../../../../../src/services/tax/windfall/windfall';

const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
const matches = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map(match => match[1]);
const module = (path: string): string => source(`src/services/tax/jurisdictions/${path}.ts`);

const checks = [
    ...matches(module('fr/declaration'), /\('([a-zA-Z0-9]+)', '(?:info|warning)'/g), ...matches(module('uk/declaration'), /key: '([a-zA-Z0-9]+)', tone/g), ...matches(module('uk/declaration'), /\('([a-zA-Z0-9]+)', '(?:info|warning)'/g),
    ...matches(module('fr/businessChoices'), /\badd\('([a-zA-Z0-9]+)', '(?:info|warning)'/g), ...matches(module('fr/businessReturn'), /'(micro[A-Z][a-zA-Z]+)'/g).filter(key => key !== 'microFarm'),
    'partnerMissing', 'careNotAllowed', 'birthDateMissing', 'veteranAge', 'studentTooOld', 'studentAgeUnknown', 'trainingLimitShared',
];
const lines = [...matches(module('fr/incomeTax'), /\badd\('([a-zA-Z0-9]+)'/g), ...matches(module('uk/incomeTax'), /\badd\('([a-zA-Z0-9]+)'/g), 'ukScottish', 'ukNonSavings'];
const paid = [...matches(module('fr/incomeTax'), /\{ key: '([a-zA-Z0-9]+)', amount/g), 'withheld'];

const windfalls = module('fr/windfalls') + module('uk/windfalls');
const windfallKeys = [
    ...matches(windfalls, /key: '([a-zA-Z0-9]+)', tone/g).map(key => `verdicts.${key}`),
    ...matches(windfalls, /notes: \[([^\n]*)/g).flatMap(list => matches(list, /key: '([a-zA-Z0-9]+)'/g)).map(key => `notes.${key}`),
    ...['earlierGifts', 'nameGiver', 'disabledAllowance', 'deferrable', 'propertyByNotary', 'siblingExemption', 'estateByNotary', 'ukGiverEstate', 'ukParentInterest'].map(key => `notes.${key}`),
    ...['familyGift', 'gift', 'estate', 'lateLifeInsurance', 'otherSale', 'preciousSale', 'loanContract', 'gamblingActivity', 'ukSale'].map(key => `declare.${key}`),
    ...['familyCash', 'allowance', 'taxable', 'left'].map(key => `figures.${key}`),
    ...['from', 'tie', 'occasion', 'giverAged', 'giverHasChildren', 'lateContributions', 'professional', 'goods', 'interest', 'deathDate', 'declared'].map(key => `questions.${key}`),
    ...WINDFALL_KINDS.map(kind => `kinds.${kind}`), ...GIVER_TIES.map(tie => `ties.${tie}`), ...SOLD_GOODS.map(goods => `goods.${goods}`),
    ...['invalid_kind', 'invalid_date', 'invalid_amount', 'missing_tie'].map(error => `errors.${error}`),
].map(key => `windfall.${key}`);

const keys: string[] = [
    ...windfallKeys, 'prepare.checks.windfallsToDeclare',
    ...DECLARATION_STEPS.flatMap(step => [`prepare.steps.${step}`, `prepare.intro.${step}`]),
    ...checks.filter(key => key !== 'reportAnomalies').map(key => `prepare.checks.${key}`),
    ...[...lines, ...paid].map(key => `prepare.tax.${key}`),
    ...lines.map(key => `report.steps.prepare.${key}`),
    ...['minor', 'choiceAtMajority', 'choice', 'choiceStudent', 'required', 'attached', 'attachmentNotAllowed', 'unknown', 'ukRequired', 'ukBusiness', 'ukRefund', 'ukNotRequired'].flatMap(status => [`prepare.duty.${status}.title`, `prepare.duty.${status}.text`]),
    ...Object.entries({
        union: ['joint', 'separate'], filing: ['own', 'support', 'attached'], investments: ['flat', 'scale'], crypto: ['flat', 'scale'], expenses: ['standard', 'actual'],
        unfurnished: ['micro', 'real'], furnished: ['micro', 'real'], marriageAllowance: ['none', 'give', 'receive'], letting: ['actual', 'allowance'],
        trading: ['actual', 'allowance'], businessLoss: ['carryForward', 'otherIncome'], foreignRegime: ['worldwide', 'claim'],
        flatTax: ['scale', 'flat'], microRegime: ['real', 'micro'], overseas: ['fixed', 'share'],
    }).flatMap(([id, options]) => [`prepare.choices.${id}.title`, `prepare.choices.${id}.text`, ...options.map(option => `prepare.choices.${id}.options.${option}`)]),
    ...(['FR', 'UK'] as const).flatMap(country => [
        `prepare.start.first.${country}`, `prepare.start.exempt.${country}`, `prepare.start.scope.${country}`, `prepare.summary.file.${country}`, `rental.intro.${country}`, `business.intro.${country}`,
        `household.people.title.${country}`, `household.people.intro.${country}`,
        ...HOUSEHOLD_STATUSES.map(status => `household.statuses.${country}.${status}`),
        ...getJurisdiction(country).declaration.documents.flatMap(({ kind }) => [`documents.kinds.${kind}`, `documents.where.${kind}`]),
    ]),
    ...['household', 'income'].map(step => `prepare.choices.settleIn.${step}`), 'report.steps.prepare.effectiveRate',
    ...['manual', 'document', 'app', 'estimate'].map(item => `prepare.sources.${item}`),
    ...['confirmed', 'changed'].map(status => `prepare.status.${status}`),
    ...['income', 'charges'].flatMap(step => [`prepare.amounts.title.${step}`, `prepare.amounts.empty.${step}`]),
    ...['child', 'other', 'partner'].map(relation => `household.relations.${relation}`),
    ...['partnerMissing', 'careNotAllowed', 'birthDateMissing', 'veteranAge'].map(issue => `household.issues.${issue}`),
    ...DEPENDANT_CARES.map(care => `household.cares.${care}`), ...SCHOOLING_LEVELS.map(level => `household.schoolingLevels.${level}`),
    ...RENTAL_KINDS.map(kind => `rental.kinds.${kind}`), ...RENTAL_FIELDS.map(field => `rental.fields.${field}`),
    ...['invalid_name', 'invalid_kind', 'invalid_year', 'invalid_amount'].map(error => `rental.errors.${error}`),
    ...['invalid_name', 'invalid_kind', 'invalid_year', 'invalid_amount', 'invalid_flag', 'invalid_date'].map(error => `business.errors.${error}`),
    ...['rental', 'business'].flatMap(records => ['title', 'edit', 'delete', 'deleteWarning', 'add', 'share.none', 'share.half'].map(key => `${records}.${key}`)), 'rental.complete',
    ...BUSINESS_KINDS.map(kind => `business.kinds.${kind}`), ...BUSINESS_FIELDS.map(field => `business.fields.${field}`), ...Object.keys(BUSINESS_FIELD_GROUPS).map(group => `business.groups.${group}`),
    ...BUSINESS_FLAGS.flatMap(flag => [`business.flags.${flag}`, `business.flagHints.${flag}`]),
    ...['here', ...RESIDENCE_STATUSES].map(status => `household.residence.statuses.${status}`),
    ...listRegistryTaxYears('UK').flatMap(year => getJurisdiction('UK').household.loanPlans?.(year) ?? []).map(plan => `household.studentLoan.plans.${plan}`),
    ...['invalid_kind', 'invalid_year', 'invalid_amount'].map(error => `documents.errors.${error}`),
    ...['invalid_year', 'invalid_member', 'invalid_date', 'invalid_amount', 'invalid_status', 'invalid_plan'].map(error => `household.errors.${error}`),
];

/** Keys written in full in the page, its components and the PDF */
const files = [...readdirSync(join(process.cwd(), 'src/components/tax/prepare')).map(file => `src/components/tax/prepare/${file}`), 'src/pages/TaxPrepare.tsx', 'src/services/tax/export/pdf.ts'];
const written = files.flatMap(file => matches(source(file), /'tax:([\w.]+)'/g));

const textOf = (locale: object, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], locale);
const missing = (locale: object, list: readonly string[]): string[] => [...new Set(list)].filter(key => typeof (textOf(locale, key) ?? textOf(locale, `${key}_other`)) !== 'string').sort();
/** The values a text expects: the two languages must ask for the same */
const holes = (text: unknown): string => [...String(text).matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join();

describe('texts of « Prepare my return »', () => {
    it('reads keys from the engines', () => {
        expect(new Set(checks).size).toBeGreaterThan(20);
        expect(new Set(lines).size).toBeGreaterThan(18);
        expect(paid.length).toBeGreaterThan(3);
        expect(written.length).toBeGreaterThan(80);
    });
    it.each([['fr', fr], ['en', en]])('has them all in %s', (_language, locale) => {
        expect(missing(locale, [...keys, ...written])).toEqual([]);
    });
    it('uses the same values in both languages', () => {
        expect([...new Set([...keys, ...written])].filter(key => holes(textOf(fr, key)) !== holes(textOf(en, key)))).toEqual([]);
    });
});
