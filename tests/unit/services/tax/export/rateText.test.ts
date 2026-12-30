/** A value of the registry in words (TGLA-393, TGLA-429), as the page « Rates used » and the AI tools read it. */
import { createInstance } from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import en from '../../../../../locales/en/tax.json';
import fr from '../../../../../locales/fr/tax.json';
import { rateText } from '../../../../../src/services/tax/export/rateText';
import { resolveRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import type { RegistryParam } from '../../../../../src/services/tax/registry/schema';

const i18n = createInstance();
beforeAll(() => i18n.init({ lng: 'fr', resources: { fr: { tax: fr }, en: { tax: en } }, interpolation: { escapeValue: false } }));

/** Spaces of numbers are not breaking: written as plain ones here */
const words = (param: RegistryParam, language = 'fr', currency = 'EUR'): string[] =>
    rateText((key, options) => String(i18n.t(key, { ...options, lng: language })), language, currency, param).map(line => line.replace(/\s/g, ' '));
const { usufruct, heirs } = resolveRegistryEntry('FR', '2026')!.entry.params;
const { estates } = resolveRegistryEntry('UK', '2026-27')!.entry.params;

describe('rateText', () => {
    it('writes a scale by age or by time in years, never in money', () => {
        expect(words(usufruct.byAge).slice(0, 2)).toEqual(['de 0 an à 21 ans : 90 %', 'de 21 ans à 31 ans : 80 %']);
        expect(words(usufruct.byAge).at(-1)).toBe('au-delà de 91 ans : 10 %');
        expect(words(estates.giftTaper, 'en', 'GBP').at(1)).toBe('3 years to 4 years: 32%');
    });

    it('writes a share of the law as a fraction', () => {
        expect(words(heirs.reservedTwoChildren)).toEqual(['2/3']);
    });

    it('says since when a rule applies, until when, and whether it is in force', () => {
        expect(words(estates.pensionsCount)).toEqual(['à partir du 6 avr. 2027']);
        const temporary: RegistryParam = { kind: 'period', start: '2027-01-01', end: '2027-12-31', sourceId: 'x' };
        expect(words(temporary)).toEqual(['du 1er janv. 2027 au 31 déc. 2027']);
        expect(words({ ...temporary, pending: true }, 'en')).toEqual(['from Jan 1, 2027 to Dec 31, 2027', 'Not in force yet']);
    });
});
