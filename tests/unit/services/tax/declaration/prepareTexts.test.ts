/** Every key the engines of « Prepare my return » write has its text, in both languages (TGLA-384). */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../../../../../locales/en/tax.json';
import fr from '../../../../../locales/fr/tax.json';
import { DECLARATION_STEPS } from '../../../../../src/services/tax/declaration/declaration';
import { DEPENDANT_CARES, HOUSEHOLD_STATUSES, SCHOOLING_LEVELS } from '../../../../../src/services/tax/household/household';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { RENTAL_FIELDS, RENTAL_KINDS } from '../../../../../src/services/tax/rental/rentalYear';
import { GIVER_TIES, SOLD_GOODS, WINDFALL_KINDS } from '../../../../../src/services/tax/windfall/windfall';

const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
const matches = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map(match => match[1]);
const module = (path: string): string => source(`src/services/tax/jurisdictions/${path}.ts`);

const checks = [
    ...matches(module('fr/declaration'), /\('([a-zA-Z]+)', '(?:info|warning)'/g), ...matches(module('uk/declaration'), /key: '([a-zA-Z]+)', tone/g), ...matches(module('uk/declaration'), /\('([a-zA-Z]+)', '(?:info|warning)'/g),
    'partnerMissing', 'careNotAllowed', 'birthDateMissing', 'studentTooOld', 'studentAgeUnknown', 'trainingLimitShared',
];
const lines = [...matches(module('fr/incomeTax'), /\badd\('([a-zA-Z]+)'/g), ...matches(module('uk/incomeTax'), /\badd\('([a-zA-Z]+)'/g)];
const paid = [...matches(module('fr/incomeTax'), /\{ key: '([a-zA-Z]+)', amount/g), 'withheld'];

const windfalls = module('fr/windfalls') + module('uk/windfalls');
const windfallKeys = [
    ...matches(windfalls, /key: '([a-zA-Z]+)', tone/g).map(key => `verdicts.${key}`),
    ...matches(windfalls, /notes: \[([^\n]*)/g).flatMap(list => matches(list, /key: '([a-zA-Z]+)'/g)).map(key => `notes.${key}`),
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
    ...['minor', 'choiceAtMajority', 'choice', 'choiceStudent', 'required', 'attached', 'attachmentNotAllowed', 'unknown', 'ukRequired', 'ukRefund', 'ukNotRequired'].flatMap(status => [`prepare.duty.${status}.title`, `prepare.duty.${status}.text`]),
    ...Object.entries({
        union: ['joint', 'separate'], filing: ['own', 'support', 'attached'], investments: ['flat', 'scale'], crypto: ['flat', 'scale'], expenses: ['standard', 'actual'],
        unfurnished: ['micro', 'real'], furnished: ['micro', 'real'], marriageAllowance: ['none', 'give', 'receive'], letting: ['actual', 'allowance'],
    }).flatMap(([id, options]) => [`prepare.choices.${id}.title`, `prepare.choices.${id}.text`, ...options.map(option => `prepare.choices.${id}.options.${option}`)]),
    ...(['FR', 'UK'] as const).flatMap(country => [
        `prepare.start.first.${country}`, `prepare.start.exempt.${country}`, `prepare.start.scope.${country}`, `prepare.summary.file.${country}`, `rental.intro.${country}`,
        `household.people.title.${country}`, `household.people.intro.${country}`,
        ...HOUSEHOLD_STATUSES.map(status => `household.statuses.${country}.${status}`),
        ...getJurisdiction(country).declaration.documents.flatMap(({ kind }) => [`documents.kinds.${kind}`, `documents.where.${kind}`]),
    ]),
    ...['manual', 'document', 'app', 'estimate'].map(item => `prepare.sources.${item}`),
    ...['confirmed', 'changed'].map(status => `prepare.status.${status}`),
    ...['income', 'charges'].flatMap(step => [`prepare.amounts.title.${step}`, `prepare.amounts.empty.${step}`]),
    ...['child', 'other', 'partner'].map(relation => `household.relations.${relation}`),
    ...['partnerMissing', 'careNotAllowed', 'birthDateMissing'].map(issue => `household.issues.${issue}`),
    ...DEPENDANT_CARES.map(care => `household.cares.${care}`), ...SCHOOLING_LEVELS.map(level => `household.schoolingLevels.${level}`),
    ...RENTAL_KINDS.map(kind => `rental.kinds.${kind}`), ...RENTAL_FIELDS.map(field => `rental.fields.${field}`),
    ...['invalid_name', 'invalid_kind', 'invalid_year', 'invalid_amount'].map(error => `rental.errors.${error}`),
    ...['invalid_kind', 'invalid_year', 'invalid_amount'].map(error => `documents.errors.${error}`),
    ...['invalid_year', 'invalid_member', 'invalid_date', 'invalid_amount', 'invalid_status'].map(error => `household.errors.${error}`),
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
