/**
 * Every line, note and choice of an estate reads as a sentence, in English and in French, with every figure it mentions;
 * and no sentence is left without a use (Epic E60 — TGLA-433).
 */
import { describe, expect, it } from 'vitest';
import {
    ESTATE_REGIMES, ESTATE_RELATIONS, estimateEstate, PARTNER_CHOICES, viewOf,
    type EstateContract, type EstateFile, type EstateSide,
} from '../../../../../src/services/tax/estate/estate';
import { compareSavings } from '../../../../../src/services/tax/estate/estateSavings';
import { ESTATE_ERRORS } from '../../../../../src/services/tax/estate/estateSchema';
import { estateText, estateTopic, savingWords } from '../../../../../src/services/tax/estate/estateWords';
import { reportText } from '../../../../../src/services/tax/export/reportText';
import { getJurisdiction, JURISDICTION_IDS, type JurisdictionId } from '../../../../../src/services/tax/jurisdictions';
import en from '../../../../../locales/en/estate.json';
import fr from '../../../../../locales/fr/estate.json';
import { asset, child, DAY, estateFile, person } from './estateFiles';

type Texts = Record<string, unknown>;
const at = (texts: Texts, path: string): unknown => path.split('.').reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? (node as Texts)[part] : undefined), texts);
const pathsOf = (texts: unknown, above = ''): string[] => (typeof texts === 'object' && texts !== null ? Object.entries(texts).flatMap(([key, value]) => pathsOf(value, above ? `${above}.${key}` : key)) : [above]);

const partner = { birthDate: '1958-04-02' };
const contract = (kind: EstateContract['kind'], over: Partial<EstateContract> = {}): EstateContract => ({ id: kind, kind, label: '', value: 400_000, ...over });
const legacy = (personId: string, amount: number) => ({ id: `to-${personId}`, personId, amount });

/** Between them, everything a country's estimate can say */
const FILES: Record<string, ReadonlyArray<Partial<EstateFile> & { side?: EstateSide }>> = {
    FR: [
        { union: 'married', partner, people: [child('a', { disabled: true }), child('b')], assets: [asset('home', 900_000, { kind: 'home' }), asset('cash', 500_000)], debts: [{ id: 'd', label: '', amount: 20_000 }], contracts: [contract('life_insurance', { beneficiaries: [{ personId: 'a', share: 1 }], contributions: 400_000, lateContributions: 200_000 }), contract('pension'), contract('pension_account')] },
        { union: 'married', partner: {}, main: {}, people: [child('a'), child('z', { of: 'partner' })], assets: [asset('cash', 90_000)], contracts: [contract('life_insurance')], wishes: { main: { partner: 'everything' } } },
        { union: 'cohabiting', partner, assets: [asset('cash', 90_000)] },
        { union: 'cohabiting', partner, people: [child('a'), person('friend', 'friend')], assets: [asset('cash', 90_000)], wishes: { main: { partner: 'everything', legacies: [legacy('friend', 80_000)] } } },
        { union: 'married', partner, people: [person('s', 'sibling')], assets: [asset('cash', 90_000)] },
        { people: [person('s', 'sibling', { spared: true }), person('msf', 'charity')], assets: [asset('cash', 90_000)], wishes: { main: { legacies: [legacy('msf', 5_000)] } } },
        { people: [person('c1', 'relative'), person('c2', 'relative')], assets: [asset('cash', 90_000)] },
        { people: [child('a', { deceased: true }), child('b'), person('g', 'grandchild', { parentId: 'a' })], assets: [asset('cash', 900_000)], wishes: { main: { legacies: [legacy('g', 50_000)] } } },
        { people: [child('a')], assets: [asset('cash', 10_000)] },
        { people: [child('a')], assets: [asset('cash', 10_000)], debts: [{ id: 'd', label: '', amount: 20_000 }] },
        { people: [child('a')], assets: [asset('cash', 10_000)], union: 'married', partner, regime: 'separation', wishes: { main: { partner: 'nothing' } } },
        { union: 'civil_partnership', partner, people: [child('a')], assets: [asset('cash', 90_000)] },
        { assets: [asset('cash', 90_000)] },
        { people: [child('a')], assets: [asset('land', 2_000_000, { kind: 'farmland', committed: true }), asset('plan', 90_000, { kind: 'tax_free', gain: 20_000 })], debts: [{ id: 'd', label: '', amount: 20_000, assetId: 'land' }] },
        { people: [child('a')], assets: [asset('firm', 900_000, { kind: 'business', committed: true })], day: '2024-06-15' },
        { union: 'married', partner, people: [child('a')], assets: [asset('cash', 90_000)], contracts: [contract('life_insurance', { split: true })] },
    ],
    UK: [
        { union: 'married', partner, people: [child('a'), child('z', { of: 'partner' }), person('rspca', 'charity')], assets: [asset('home', 900_000, { kind: 'home', owner: 'both' }), asset('cash', 900_000), asset('firm', 4_000_000, { kind: 'business' })], debts: [{ id: 'd', label: '', amount: 20_000 }], contracts: [contract('pension'), contract('life_insurance')], wishes: { main: { legacies: [legacy('rspca', 50_000)] } } },
        { union: 'cohabiting', partner, assets: [asset('cash', 90_000)] },
        { union: 'cohabiting', partner, people: [child('a')], assets: [asset('home', 90_000, { kind: 'home', owner: 'both' })], wishes: { main: { partner: 'everything', legacies: [{ id: 'l', personId: 'a', assetId: 'home' }] } } },
        { people: [child('a'), child('b'), person('rspca', 'charity')], assets: [asset('home', 1_900_000, { kind: 'home' }), asset('cash', 500_000)], wishes: { main: { legacies: [legacy('rspca', 400_000)] } }, gifts: [{ id: 'g', personId: 'a', date: '2021-05-01', amount: 500_000 }] },
        { region: 'scotland', people: [child('a')], assets: [asset('cash', 10_000)], debts: [{ id: 'd', label: '', amount: 20_000 }], wishes: { main: { legacies: [legacy('a', 5_000)] } } },
        { people: [person('friend', 'friend')], assets: [asset('cash', 10_000)] },
        { people: [child('a')], assets: [asset('cash', 10_000)], contracts: [contract('pension')], day: '2028-01-01' },
        { people: [person('friend', 'friend')], assets: [asset('cash', 10_000)], wishes: { main: { legacies: [legacy('friend', 20_000)] } } },
        { union: 'widowed', unusedBands: { threshold: 1, home: 1 }, people: [child('a')], assets: [asset('home', 400_000, { kind: 'home' }), asset('car', 10_000, { kind: 'movables' }), asset('coins', 9_000, { kind: 'other' })], debts: [{ id: 'd', label: '', amount: 20_000, assetId: 'home' }] },
        { union: 'married', partner, assets: [asset('cash', 90_000)], wishes: { main: { partner: 'everything' } } },
    ],
};

/** Between them, every way to pay less */
const SAVING_FILES: typeof FILES = {
    FR: [
        { main: { birthDate: '1966-05-12' }, union: 'married', partner, people: [child('a'), child('z', { of: 'partner' }), person('g', 'grandchild', { parentId: 'a' })], assets: [asset('home', 900_000, { kind: 'home' }), asset('cash', 900_000), asset('firm', 90_000, { kind: 'business' })], contracts: [contract('life_insurance')], wishes: { main: { partner: 'everything' } } },
        { union: 'married', regime: 'separation', partner, people: [child('a')], assets: [asset('cash', 151_500), asset('furniture', 0, { kind: 'movables' }), asset('hers', 1_000_000, { holder: 'partner' })], wishes: { main: { partner: 'quarter' } } },
        { union: 'married', regime: 'separation', partner, people: [child('a')], assets: [asset('cash', 600_000)], wishes: { main: { partner: 'everything' } } },
        { union: 'civil_partnership', partner, people: [child('a')], assets: [asset('cash', 400_000)] },
        { union: 'cohabiting', partner, people: [child('a')], assets: [asset('cash', 400_000)] },
        { main: { birthDate: '1966-05-12' }, people: [child('a')], assets: [asset('shares', 400_000, { kind: 'investments', gain: 90_000 }), asset('coins', 90_000, { kind: 'crypto' })] },
    ],
    UK: [
        { people: [child('a'), person('f', 'friend')], assets: [asset('home', 400_000, { kind: 'home' }), asset('cash', 300_000)], contracts: [contract('pension')], wishes: { main: { legacies: [{ id: 'l', personId: 'f', assetId: 'home' }] } } },
        { people: [child('a'), person('rspca', 'charity')], assets: [asset('cash', 500_000)], wishes: { main: { legacies: [legacy('rspca', 15_000)] } } },
        { union: 'married', partner, people: [child('a')], assets: [asset('home', 500_000, { kind: 'home' }), asset('cash', 2_000_000)], wishes: { main: { partner: 'everything' } } },
        { union: 'cohabiting', partner, people: [child('a')], assets: [asset('cash', 700_000)] },
        { people: [child('a')], assets: [asset('cash', 500_000), asset('flat', 200_000, { kind: 'property', gain: 90_000 }), asset('house', 200_000, { kind: 'property' })] },
        { union: 'married', partner, people: [child('a', { birthDate: '2015-05-01' })], assets: [asset('shares', 900_000, { kind: 'investments', gain: 90_000 }), asset('isa', 90_000, { kind: 'tax_free' }), asset('coins', 90_000, { kind: 'crypto' }), asset('firm', 900_000, { kind: 'business' })], wishes: { main: { partner: 'nothing' } } },
    ],
};

/** The figures a text mentions and nobody gives; the text itself when it is missing */
const gapsOf = (path: string, params: Readonly<Record<string, unknown>> = {}): string[] => {
    const text = at(en, path);
    return typeof text === 'string' ? [...text.matchAll(/\{\{(\w+)/g)].filter(([, name]) => !(name in params)).map(([, name]) => `${path} {{${name}}}`) : [path];
};

describe('the texts of an estate', () => {
    it('are the same in both languages, with the same figures', () => {
        expect(pathsOf(fr)).toEqual(pathsOf(en));
        const figures = (texts: Texts, path: string): string[] => [...String(at(texts, path)).matchAll(/\{\{(\w+)/g)].map(([, name]) => name).sort();
        expect(pathsOf(en).filter(path => figures(en, path).join() !== figures(fr, path).join())).toEqual([]);
    });

    it('say everything an estimate can say, and nothing else', () => {
        const used = new Set<string>();
        const gaps = new Set<string>();
        const check = (path: string, params?: Readonly<Record<string, unknown>>): void => {
            used.add(path);
            gapsOf(path, params).forEach(gap => gaps.add(gap));
        };
        for (const country of JURISDICTION_IDS) {
            const { estate } = getJurisdiction(country);
            for (const { side = 'main', ...over } of FILES[country]) {
                const file = estateFile({ jurisdiction: country, ...over });
                const { first, second } = estimateEstate(estate, file, side, file.day ?? DAY);
                estate.official(viewOf(file, side, file.day ?? DAY), first).answers?.forEach(({ key }) => check(`official.answers.${key}`));
                for (const { figures, heirs, notes } of second ? [first, second] : [first]) {
                    figures.forEach(({ key, params }) => check(`figures.${key}`, params));
                    notes.forEach(({ key, params }) => check(`notes.${key}`, params));
                    heirs.forEach(({ received, steps, exempt }) => {
                        received.forEach(({ key, params }) => check(`received.${key}`, params));
                        steps.forEach(({ key, params }) => check(`calc.${key}`, params));
                        if (exempt) check(`exempt.${exempt}`);
                    });
                }
            }
        }
        expect([...gaps]).toEqual([]);
        const written = ['figures', 'received', 'calc', 'exempt', 'notes', 'official.answers'].flatMap(group => pathsOf(at(en, group), group));
        expect(written.filter(path => !used.has(path))).toEqual([]);
    });

    it('explain every way to pay less, with the figures they mention, and no other', () => {
        const ways = JURISDICTION_IDS.flatMap(country => getJurisdiction(country).estate.ways(DAY));
        expect(ways.flatMap(({ id, params }) => ['title', 'text', 'how', 'lose'].flatMap(part => gapsOf(`savings.items.${id}.${part}`, params)))).toEqual([]);
        expect(Object.keys(at(en, 'savings.items') as Texts).filter(id => !ways.some(way => way.id === id))).toEqual([]);
        for (const country of JURISDICTION_IDS) {
            const ids = getJurisdiction(country).estate.ways(DAY).map(({ id }) => id);
            expect(new Set(ids).size).toBe(ids.length);
        }
    });

    it('never show a number of years, days or payments as money', () => {
        const said = ([['en', en], ['fr', fr]] as const).flatMap(([language, texts]) => {
            const { params } = reportText(key => key, language, 'GBP', { wholeAmounts: true });
            const fill = (text: unknown, figures: Record<string, string>): string => String(text).replace(/\{\{(\w+)\}\}/g, (_, name: string) => figures[name]);
            return JURISDICTION_IDS.flatMap(country => getJurisdiction(country).estate.ways(DAY)).flatMap(({ id, params: raw }) => ['text', 'how', 'lose'].map(part => fill(at(texts, `savings.items.${id}.${part}`), params(raw))));
        });
        expect(said.join(' ')).toMatch(/within 60 days/);
        expect(said.filter(text => /£[\d,.]+ (?:years?|months?|days?|parts?|times?)\b|\d\s£ (?:ans?|mois|jours?|fois)\b/.test(text))).toEqual([]);
    });

    it('say what is particular to a file, and no other sentence', () => {
        const used = new Set<string>();
        const gaps = new Set<string>();
        for (const country of JURISDICTION_IDS) {
            for (const { side = 'main', ...over } of SAVING_FILES[country]) {
                const file = estateFile({ jurisdiction: country, ...over });
                for (const saving of compareSavings(getJurisdiction(country).estate, file, side, DAY)) {
                    const t = (key: string, params?: Record<string, unknown>): string => {
                        if (key.startsWith('tax:')) return key;
                        const path = key.replace('estate:', '');
                        const text = at(en, path);
                        // « 1 month », « 6 months »: which one depends on the count
                        if (text === undefined && at(en, `${path}_other`)) return String(at(en, `${path}_other`));
                        used.add(path);
                        gapsOf(path, params).forEach(gap => gaps.add(gap));
                        return String(text);
                    };
                    const format = { t, params: (raw: object | undefined) => Object.fromEntries(Object.entries(raw ?? {}).map(([name, value]) => [name, String(value)])), money: String, date: String };
                    savingWords({ id: 'one', file }, side, saving, estateText({ id: 'one', file }, side, format));
                }
            }
        }
        expect([...gaps]).toEqual([]);
        const particular = pathsOf(at(en, 'savings.items'), 'savings.items').filter(path => !/\.(title|text|how|lose)$/.test(path));
        // Only said while a measure lasts, once its law is published (`frMoneyGifts2027.test.ts`)
        const forAWhile = ['savings.items.familyCash.here'];
        expect(particular.filter(path => !used.has(path) && !forAWhile.includes(path))).toEqual([]);
    });

    it('explain everything there is to do after a death, and nothing else', () => {
        const cases: Record<string, ReadonlyArray<Partial<EstateFile>>> = {
            FR: [{ union: 'married', partner, people: [child('a')], assets: [asset('cash', 900_000), asset('coins', 9_000, { kind: 'crypto' })] }],
            UK: [{ union: 'married', partner, people: [child('a')], assets: [asset('cash', 900_000), asset('shares', 9_000, { kind: 'investments' }), asset('flat', 9_000, { kind: 'property' })], wishes: { main: { partner: 'nothing' } } }, { union: 'widowed', unusedBands: { threshold: 1, home: 0 } }],
        };
        const tasks = JURISDICTION_IDS.flatMap(country => cases[country].flatMap(over => {
            const { estate } = getJurisdiction(country);
            const view = viewOf(estateFile({ jurisdiction: country, ...over }), 'main', DAY);
            return estate.tasks(view, estate.estimate(view));
        }));
        expect([...new Set(tasks.flatMap(({ id, params }) => ['title', 'when', 'text'].flatMap(part => gapsOf(`after.items.${id}.${part}`, params))))]).toEqual([]);
        expect(Object.keys(at(en, 'after.items') as Texts).filter(id => !tasks.some(task => task.id === id))).toEqual([]);
    });

    it('introduce the subject in each country, with the figures of its guide and its own words', () => {
        const sections = Object.keys(at(en, 'learn.sections') as Texts);
        expect(sections).toEqual(['what', 'who', 'tax', 'less', 'traps', 'start']);
        const wordsOf = (country: JurisdictionId): readonly string[] => getJurisdiction(country).estate.words;
        expect(JURISDICTION_IDS.flatMap(country => [
            ...sections.flatMap(section => gapsOf(`learn.${country}.${section}`, estateTopic(country, DAY)?.params)),
            ...wordsOf(country).flatMap(word => ['name', 'meaning'].flatMap(part => gapsOf(`learn.words.${word}.${part}`))),
        ])).toEqual([]);
        expect(Object.keys(at(en, 'learn.words') as Texts).filter(word => !JURISDICTION_IDS.some(country => wordsOf(country).includes(word)))).toEqual([]);
        // A year the registry does not know yet has the last figures
        expect(estateTopic('FR', '2031-01-01')?.params).toEqual(estateTopic('FR', DAY)?.params);
    });

    it('say what becomes of everything a file can hold, with the figures they mention, and nothing else', () => {
        const wanted = JURISDICTION_IDS.flatMap(country => {
            const { assetKinds, contractKinds, assetQuestions, kinds } = getJurisdiction(country).estate;
            const rules = kinds(DAY);
            return [...assetKinds, ...contractKinds].flatMap(kind => {
                const asked = kind in assetQuestions && assetQuestions[kind as keyof typeof assetQuestions] === 'committed' ? ['committed', 'hint'] : [];
                return ['name', 'death', 'avoid', ...asked].map(part => ({ part, path: `kinds.${country}.${kind}.${part}`, params: rules[kind]?.params }));
            });
        });
        expect(wanted.flatMap(({ path, params }) => gapsOf(path, params))).toEqual([]);
        expect(pathsOf(at(en, 'kinds'), 'kinds').filter(path => !wanted.some(one => one.path === path))).toEqual([]);
        // These are said even in a year whose figures are not known
        expect(wanted.filter(({ part }) => part === 'name' || part === 'committed').flatMap(({ path }) => gapsOf(path))).toEqual([]);
    });

    it('name every choice', () => {
        const wanted = [
            ...ESTATE_RELATIONS.map(relation => `relations.${relation}`), ...PARTNER_CHOICES.map(choice => `partnerChoices.${choice}`),
            ...ESTATE_REGIMES.flatMap(regime => [`regimes.${regime}.name`, `regimes.${regime}.hint`]), ...ESTATE_ERRORS.map(error => `errors.${error}`),
            ...JURISDICTION_IDS.map(country => `disclaimer.${country}`),
        ];
        expect(wanted.filter(path => typeof at(en, path) !== 'string')).toEqual([]);
    });
});
