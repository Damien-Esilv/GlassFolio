/**
 * Gifts of money made in France in 2027 (loi de finances pour 2027, art. 9; Epic E60 — TGLA-434, TGLA-442): the family gift
 * is higher that year, whatever the age of who gives. Nothing of it counts before its law is published, whatever the registry
 * says today.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { estimateEstate, totalTax, viewOf, type EstateFile } from '../../../../../src/services/tax/estate/estate';
import { estateDates, type WorkedDate } from '../../../../../src/services/tax/estate/estateDates';
import { planEstate } from '../../../../../src/services/tax/estate/estatePlanner';
import { dateReminder } from '../../../../../src/services/tax/estate/estateReminders';
import { compareSavings, type EstateSaving } from '../../../../../src/services/tax/estate/estateSavings';
import { estateText, savingWords } from '../../../../../src/services/tax/estate/estateWords';
import { reportText, type ReportTranslate } from '../../../../../src/services/tax/export/reportText';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { REMINDER_KEYS } from '../../../../../src/services/tax/reminders/reminders';
import { reminderText } from '../../../../../src/services/tax/reminders/reminderText';
import type { Windfall } from '../../../../../src/services/tax/windfall/windfall';
import { translator } from '../export/pdfText';
import { child, DAY, estateFile, person, worth } from './estateFiles';

const law = vi.hoisted(() => ({ published: true }));
vi.mock('../../../../../src/services/tax/registry/loadRegistry', async importOriginal => {
    const original = await importOriginal<typeof import('../../../../../src/services/tax/registry/loadRegistry')>();
    return {
        ...original,
        registryRules: (...asked: Parameters<typeof original.registryRules>) => {
            const entry = original.registryRules(...asked);
            if (entry.countryCode !== 'FR' || !entry.params.reducedGifts) return entry;
            const { pending: _, ...period } = entry.params.reducedGifts.period;
            return { ...entry, params: { ...entry.params, reducedGifts: { ...entry.params.reducedGifts, period: { ...period, ...(law.published ? {} : { pending: true }) } } } };
        },
    };
});
beforeEach(() => { law.published = true; });

const { estate, windfalls } = getJurisdiction('FR');
const family = { people: [child('a', { birthDate: '1990-01-01' })], assets: worth(300_000) };
const born = (birthDate: string): Pick<EstateFile, 'main'> => ({ main: { birthDate } });
const given = { id: 'g', personId: 'a', date: '2020-01-01', amount: 31_865, familyCash: true };
const saving = (wanted: string, day: string, over: Partial<EstateFile> = {}): EstateSaving | undefined =>
    compareSavings(estate, estateFile({ ...family, ...over }), 'main', day).find(({ id }) => id === wanted);
const familyCash = (day: string, over?: Partial<EstateFile>): EstateSaving | undefined => saving('familyCash', day, over);

const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
/** The file of the family, and the words of a language for it */
async function saidIn(language: 'fr' | 'en') {
    const item = { id: 'one', file: estateFile(family) };
    const instance = await translator(language);
    const t: ReportTranslate = (key, params) => instance.t(key, params ?? {});
    const text = estateText(item, 'main', { t, ...reportText(t, language, 'EUR', { rounded: true }), date: String });
    return { item, t, words: (one: EstateSaving | undefined) => savingWords(item, 'main', one!, text) };
}

describe('the family gift of money in 2027', () => {
    it('goes up to 70,000 for the year, then back', () => {
        expect(familyCash('2026-12-31')?.given).toEqual([{ personId: 'a', amount: 31_865 }]);
        expect(familyCash('2027-01-01')).toMatchObject({ given: [{ personId: 'a', amount: 70_000 }], tax: { before: 38_194, after: 24_194, saving: 14_000 } });
        expect(familyCash('2027-12-31')?.given).toEqual([{ personId: 'a', amount: 70_000 }]);
        expect(familyCash('2028-01-01')?.given).toEqual([{ personId: 'a', amount: 31_865 }]);
    });

    it('waits for the law', () => {
        law.published = false;
        expect(familyCash('2027-03-01')?.given).toEqual([{ personId: 'a', amount: 31_865 }]);
    });

    it('is open at any age, and counts what was given before', () => {
        expect(familyCash('2027-03-01', born('1940-01-01'))?.given).toEqual([{ personId: 'a', amount: 70_000 }]);
        expect(familyCash('2028-01-01', born('1940-01-01'))).toBeUndefined();
        expect(familyCash('2027-03-01', { gifts: [given] })?.given).toEqual([{ personId: 'a', amount: 38_135 }]);
    });

    it('says that its limit is higher for now, and only then', () => {
        expect(familyCash('2027-03-01')?.here).toEqual({ raised: 70_000 });
        expect(familyCash('2026-12-31')).not.toHaveProperty('here');
    });

    it.each([
        ['fr', "En ce moment, cette limite est portée à 70 000 €, quel que soit l'âge de la personne qui donne.", 'Ici, 38 135 € de plus peuvent être donnés sans impôt.'],
        ['en', 'For now, this limit is raised to €70,000, whatever the age of the one who gives.', 'Here, €38,135 more can be given without tax.'],
    ] as const)('reads as a sentence, beside its solution and in its reminder (%s)', async (language, limit, more) => {
        const { item, t, words } = await saidIn(language);
        expect(plain(words(familyCash('2027-03-01')).text)).toContain(limit);
        const [raised] = estateDates(estate, item.file, 'main', DAY, '2027-01-01').filter(({ key }) => key === 'frFamilyCashRaised');
        expect(plain(reminderText(dateReminder(item, raised), t, language, 'EUR').body)).toContain(more);
    });

    it('stays free in the estates of later years', () => {
        const taxIn2030 = (gifts: EstateFile['gifts']): number => totalTax(estimateEstate(estate, estateFile({ ...family, gifts }), 'main', '2030-06-15'));
        const made = { ...given, date: '2027-06-15', amount: 70_000 };
        expect(taxIn2030([made])).toBe(taxIn2030([]));
        // Made a year later, it uses 38,135 of the allowance
        expect(taxIn2030([{ ...made, date: '2028-06-15' }])).toBe(taxIn2030([]) + 7_627);
    });
});

describe('the gifts taxed at a single rate in 2027', () => {
    it.each([
        ['fr', "au moins 1,1 % de la somme à un organisme d'aide aux personnes en difficulté. Le taux descend à 5 %"],
        ['en', 'at least 1.1% of it to an organisation that helps people in need. The rate falls to 5%'],
    ] as const)('say how a payment to people in need lowers it, between the gift and its declaration (%s)', async (language, option) => {
        const { words } = await saidIn(language);
        const how = words(saving('reducedGift', '2027-03-01')).how.map(plain);
        expect(how).toHaveLength(3);
        expect(how[1]).toContain(option);
    });

    it('are in no plan while their law is only voted', () => {
        const planned = (): string[] => planEstate(estate, estateFile({ ...family, assets: worth(600_000), aims: { effort: 'alone', giving: 'for_good', keep: 0 } }), 'main', '2027-01-01')?.steps.map(({ id }) => id) ?? [];
        expect(planned()).toContain('reducedGift');
        law.published = false;
        expect(planned()).not.toContain('reducedGift');
    });
});

describe('the dates of 2027', () => {
    const dates = (key: string, over: Partial<EstateFile> = {}): WorkedDate[] => estateDates(estate, estateFile({ ...family, ...over }), 'main', DAY, '2041-06-15').filter(date => date.key === key);

    it('say when more can be given, how much more, and until when', () => {
        expect(dates('frFamilyCashRaised')).toMatchObject([{ day: '2027-01-01', from: ['main'], params: { limit: 70_000 }, amount: 38_135, saving: 7_627 }]);
        expect(dates('frFamilyCashRaisedEnds')).toMatchObject([{ day: '2028-01-01', by: '2027-12-31', params: { limit: 70_000 }, amount: 38_135, saving: 7_627 }]);
        // Those who gave before, or are too old for the usual one
        expect(dates('frFamilyCashRaised', { gifts: [given] })).toMatchObject([{ amount: 38_135 }]);
        expect(dates('frFamilyCashRaised', born('1940-01-01'))).toMatchObject([{ amount: 70_000, saving: 14_000 }]);
        law.published = false;
        expect([...dates('frFamilyCashRaised'), ...dates('frFamilyCashRaisedEnds')]).toEqual([]);
    });

    it('say when money starts being taxed less, and until when', () => {
        const [starts] = dates('frReducedGift');
        const [ends] = dates('frReducedGiftEnds');
        expect(starts).toMatchObject({ day: '2027-01-01', from: ['main'], params: { limit: 150_000 } });
        expect(starts).not.toHaveProperty('by');
        expect(ends).toMatchObject({ day: '2028-01-01', by: '2027-12-31', amount: 150_000 });
        // What it saves on the first day is what it stops saving after the last
        expect(starts.saving).toBeGreaterThan(0);
        expect([starts.saving, starts.amount]).toEqual([ends.saving, ends.amount]);
        law.published = false;
        expect([...dates('frReducedGift'), ...dates('frReducedGiftEnds')]).toEqual([]);
    });

    it('do not end it at eighty that year', () => {
        expect(dates('frFamilyCashAge', born('1947-03-10'))).toEqual([]);
        expect(dates('frFamilyCashRaisedEnds', born('1947-03-10'))).toMatchObject([{ by: '2027-12-31', amount: 70_000 }]);
        expect(dates('frFamilyCashAge', born('1948-03-10'))).toMatchObject([{ by: '2028-03-09', amount: 31_865 }]);
        law.published = false;
        expect(dates('frFamilyCashAge', born('1947-03-10'))).toMatchObject([{ by: '2027-03-09', amount: 31_865 }]);
    });

    it('open it whole to a child who comes of age then', () => {
        expect(dates('frGiftAdult', { people: [child('a', { birthDate: '2009-09-01' })] })).toMatchObject([{ day: '2027-09-01', amount: 70_000, saving: 14_000 }]);
        expect(dates('frGiftAdult', { people: [child('a', { birthDate: '2009-09-01' })], ...born('1940-01-01') })).toMatchObject([{ day: '2027-09-01', amount: 70_000 }]);
    });

    it('all have their words', () => {
        const keys = estate.dates(viewOf(estateFile(family), 'main', DAY)).map(({ key }) => key);
        expect(keys).toContain('frFamilyCashRaisedEnds');
        expect(REMINDER_KEYS).toEqual(expect.arrayContaining(keys));
    });

    it('go to nieces and nephews without a descendant', () => {
        const people = [person('s', 'sibling'), person('n', 'niece_nephew', { parentId: 's' })];
        expect(dates('frFamilyCashRaised', { people })).toMatchObject([{ amount: 38_135 }]);
    });
});

describe('money received in 2027', () => {
    const received = (over: Partial<Windfall>): number | undefined => {
        const date = over.date ?? '2027-03-01';
        const money: Windfall = { id: 'w', jurisdiction: 'FR', taxYear: date.slice(0, 4), kind: 'cash_gift', tie: 'parent', amount: 100_000, updatedAt: '', ...over, date };
        return windfalls.advise(money, [], {}).figures.find(({ key }) => key === 'familyCash')?.amount;
    };

    it('has the same limit, whatever the age of who gave', () => {
        expect(received({})).toBe(70_000);
        expect(received({ giverAged: true })).toBe(70_000);
        expect(received({ date: '2026-12-31' })).toBe(31_865);
        expect(received({ date: '2026-12-31', giverAged: true })).toBeUndefined();
        law.published = false;
        expect(received({})).toBe(31_865);
        expect(received({ giverAged: true })).toBeUndefined();
    });
});
