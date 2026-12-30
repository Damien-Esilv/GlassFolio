/** What the people of a file are called, on the page, in the PDF and by the AI tools (Epic E60 — TGLA-433). */
import { describe, expect, it } from 'vitest';
import { PARTNER, type EstateFile, type EstateSide } from '../../../../../src/services/tax/estate/estate';
import { HOUSEHOLD_CASE, type EstateCase } from '../../../../../src/services/tax/estate/estateService';
import type { EstateSaving } from '../../../../../src/services/tax/estate/estateSavings';
import type { EstatePlan } from '../../../../../src/services/tax/estate/estatePlanner';
import { estateText, heirName, kindsWords, linesOf, memberName, planWords, sayLine, savingsOf, savingWords, taskWords, type EstateText, type KindWords } from '../../../../../src/services/tax/estate/estateWords';
import { getJurisdiction, JURISDICTION_IDS } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile, person, worth } from './estateFiles';

const t = (key: string, params?: Record<string, unknown>): string => (params ? `${key} ${Object.values(params).join()}` : key);
const household = (over: Partial<EstateFile> = {}) => ({ id: 'household', file: estateFile({ union: 'married', partner: { name: 'Camille' }, ...over }) });
const relative = (over: Partial<EstateFile> = {}) => ({ id: 'r1', self: 'me', file: estateFile({ main: { name: 'Monique' }, union: 'married', partner: {}, ...over }) });

describe('the names of a file', () => {
    it('call the user « you », in their own file and in that of a relative', () => {
        expect(memberName(household(), 'main', t)).toBe('tax:earnedIncome.you');
        expect(memberName(relative(), 'main', t)).toBe('Monique');
        expect(heirName(relative({ people: [child('me', { name: 'Someone' })] }), 'main', 'me', t)).toBe('tax:earnedIncome.you');
        // When their partner dies, the user is the one who is left
        expect(heirName(household(), 'partner', PARTNER, t)).toBe('tax:earnedIncome.you');
        expect(heirName(household(), 'main', PARTNER, t)).toBe('Camille');
    });

    it('say who a partner without a name is', () => {
        expect(memberName(household({ partner: {} }), 'partner', t)).toBe('tax:earnedIncome.partner');
        expect(memberName(relative(), 'partner', t)).toBe('estate:who.partnerOf Monique');
    });

    it('use the place in the family without a name, with a number when several have the same', () => {
        const one = relative({ people: [child('me', { name: '' }), child('a', { name: '' }), person('b', 'sibling', { name: '' })] });
        expect(['a', 'b'].map(id => heirName(one, 'main', id, t))).toEqual(['estate:relations.child', 'estate:relations.sibling']);
        const several = relative({ people: [child('a', { name: '' }), child('b', { name: 'Zoe' }), child('c', { name: '' })] });
        expect(['a', 'b', 'c'].map(id => heirName(several, 'main', id, t))).toEqual(['estate:relations.child 1', 'Zoe', 'estate:relations.child 2']);
    });
});

/** « <value> » marks what was formatted on its way into a sentence */
const params: EstateText['params'] = raw => Object.fromEntries(Object.entries(raw ?? {}).map(([key, value]) => [key, `<${value}>`]));
const format = { t, params, money: (value: number): string => `${value}€`, date: (day: string): string => `on ${day}` };
const textOf = (item: Pick<EstateCase, 'id' | 'file' | 'self'>, side: EstateSide = 'main', say = t): EstateText => estateText(item, side, { ...format, t: say });

describe('the lines of a file', () => {
    const item = household({
        regime: 'separation', people: [child('z', { name: 'Zoe', birthDate: '2015-02-03', of: 'partner' }), person('g', 'grandchild', { name: 'Gus', parentId: 'z', deceased: true, disabled: true }), person('f', 'friend', { name: 'Flo' })],
        assets: [asset('flat', 200_000, { label: 'Flat in Lyon', kind: 'home', holder: 'both' }), asset('cash', 5_000, { label: '', holder: 'partner' })],
    });
    const lines = linesOf(item, textOf(item));

    it('say what each thing is, whose it is and what it is worth', () => {
        expect(lines.asset(item.file.assets[0])).toEqual({ name: 'Flat in Lyon', about: ['estate:kinds.FR.home.name', 'estate:side.both'], amount: '200000€' });
        // Without a name of its own, a thing is not said twice
        expect(lines.asset(item.file.assets[1])).toEqual({ name: 'estate:kinds.FR.savings.name', about: ['Camille'], amount: '5000€' });
        expect(lines.debt({ id: 'd', label: '', amount: 90, insured: true })).toEqual({ name: 'estate:debts.one', about: ['tax:earnedIncome.you', 'estate:debts.insuredShort'], amount: '90€' });
        // Alone, or when everything is of both, there is nobody to name
        const alone = household({ union: 'single', partner: undefined });
        expect(linesOf(alone, textOf(alone)).asset(asset('cash', 1))).toEqual({ name: 'cash', about: ['estate:kinds.FR.savings.name'], amount: '1€' });
        const shared = household({ regime: 'universal' });
        expect(linesOf(shared, textOf(shared)).asset(asset('cash', 1)).about).toEqual(['estate:kinds.FR.savings.name']);
    });

    it('say what becomes of a kind of thing, unless the rules of the year are not known', () => {
        expect(textOf(item).kindSays('home', 'death')).toBe('estate:kinds.FR.home.death <0.2>');
        const before = textOf({ ...item, file: { ...item.file, day: '2024-06-15' } });
        expect([before.kindSays('home', 'avoid'), before.kindSays('business', 'hint')]).toEqual(['estate:kinds.FR.home.avoid <0.2>', undefined]);
    });

    it('say what the law asked about a thing or a contract', () => {
        expect(lines.asset(asset('shares', 500, { kind: 'investments', gain: 40 })).about).toContain('estate:assets.gainShort 40€');
        expect(lines.asset(asset('firm', 500, { kind: 'business', committed: true })).about).toContain('estate:assets.committedShort');
        expect(lines.contract({ id: 'c', kind: 'life_insurance', label: '', value: 10, split: true }).about).toContain('estate:contracts.splitShort');
    });

    it('name who a contract pays, with their part when there are several', () => {
        const paid = (...shares: number[]): string[] => lines.contract({ id: 'c', kind: 'life_insurance', label: 'Vie', value: 10, holder: 'partner', beneficiaries: shares.map((share, index) => ({ personId: ['z', 'f'][index], share })) }).about;
        expect(paid(1)).toEqual(['estate:kinds.FR.life_insurance.name', 'Camille', 'estate:contracts.named Zoe']);
        expect(paid(0.75, 0.25).at(-1)).toBe('estate:contracts.named Zoe (<0.75>), Flo (<0.25>)');
        expect(lines.contract({ id: 'c', kind: 'pension', label: '', value: 10 })).toEqual({ name: 'estate:kinds.FR.pension.name', about: ['tax:earnedIncome.you'], amount: '10€' });
    });

    it('place everyone in the family', () => {
        const [zoe, gus, flo] = item.file.people.map(lines.person);
        expect(zoe).toEqual({ name: 'Zoe', about: ['estate:relations.child', 'estate:people.parentIs Camille', 'on 2015-02-03'] });
        expect(gus.about).toEqual(['estate:relations.grandchild', 'estate:people.parentIs Zoe', 'estate:people.deceasedShort', 'estate:people.disabledShort']);
        expect(flo.about).toEqual(['estate:relations.friend']);
        expect(lines.person(person('s', 'sibling')).about).toEqual(['estate:relations.sibling', 'estate:people.familyIs tax:earnedIncome.you']);
    });

    it('say what is left, and what was given', () => {
        expect(lines.legacy({ id: 'l', personId: 'f', assetId: 'flat' })).toEqual({ name: 'estate:wishes.name Flo', about: ['Flat in Lyon'] });
        expect(lines.legacy({ id: 'l', personId: 'f', amount: 300 }).about).toEqual(['300€']);
        expect(lines.legacy({ id: 'l', personId: 'f', share: 0.1 }).about).toEqual(['estate:wishes.shareOf <0.1>']);
        expect(lines.gift({ id: 'g', personId: 'z', date: '2020-01-02', amount: 1_000, familyCash: true, extra: true }))
            .toEqual({ name: 'estate:gifts.name Zoe', about: ['on 2020-01-02', 'estate:gifts.familyCashShort', 'estate:gifts.extraShort'], amount: '1000€' });
    });
});

describe('the words of an estimate', () => {
    it('turn a line or a note into a sentence, with its figures', () => {
        expect(sayLine('figures', { key: 'homeReduction', params: { rate: 0.2 } }, format)).toBe('estate:figures.homeReduction <0.2>');
        expect(sayLine('notes', { key: 'noHeir' }, format)).toBe('estate:notes.noHeir ');
    });

    it('are those of the day of the file, seen from the one who dies', () => {
        const item = household({ day: '2030-02-03' });
        const seen = textOf(item, 'partner');
        expect(seen.day).toBe('2030-02-03');
        expect([seen.member('main'), seen.member('partner'), seen.person(PARTNER)]).toEqual(['tax:earnedIncome.you', 'Camille', 'tax:earnedIncome.you']);
        expect([seen.asks('extra'), seen.asks('unusedBands')]).toEqual([true, false]);
        expect(seen.figures.giftYears).toBe('<15>');
    });
});

describe('the words of a way to pay less', () => {
    const item = household({ people: [child('z', { name: 'Zoe' }), child('l', { name: '' })], assets: [asset('flat', 1, { label: 'Flat in Lyon' }), asset('barn', 1, { label: '', kind: 'property' })] });
    const way = (id: string, over: Partial<EstateSaving> = {}): EstateSaving => ({ id, topic: 'gifts', effort: 'alone', giving: 'nothing', legalRef: '', officialUrl: '', ...over });
    const words = (saving: EstateSaving, say?: typeof t) => savingWords(item, 'main', saving, textOf(item, 'main', say));

    it('name the things and the people it is about', () => {
        expect(item.file.assets.map(textOf(item).assetName)).toEqual(['Flat in Lyon', 'estate:kinds.FR.property.name']);
        expect(words(way('bare', { about: ['flat'], params: { months: 3 } })).title).toBe('estate:savings.titleAbout estate:savings.items.bare.title <3>,Flat in Lyon');
        expect(words(way('adoption', { about: ['z', 'l'] })).title).toBe('estate:savings.titleAbout estate:savings.items.adoption.title ,Zoe, estate:relations.child');
    });

    it('add what is only true of this file', () => {
        expect(words(way('bare', { params: { months: 3 }, here: { value: 5 } })).text).toBe('estate:savings.items.bare.text <3> estate:savings.items.bare.here <3>,<5>');
        expect(words(way('charity', { here: { more: 5 }, say: 'complete' })).text).toBe('estate:savings.items.charity.text  estate:savings.items.charity.complete <5>');
    });

    it('say what the partner would be left, and one step per line', () => {
        const say = (key: string, values?: Record<string, unknown>): string => (key.endsWith('.how') ? 'First\nThen\n' : t(key, values));
        expect(words(way('spouseShare', { choice: 'usufruct' }), say)).toEqual({
            title: 'estate:savings.items.spouseShare.title ', text: 'estate:savings.items.spouseShare.text  estate:savings.best.tax estate:partnerChoices.usufruct',
            how: ['First', 'Then'], lose: 'estate:savings.items.spouseShare.lose ', badges: [], rows: [],
        });
        // Chosen for what the partner has, not for the tax
        const theirs = { ...item, file: { ...item.file, aims: { first: 'partner' as const } } };
        expect(savingWords(theirs, 'main', way('spouseShare', { choice: 'usufruct' }), textOf(theirs)).text).toContain('estate:savings.best.partner estate:partnerChoices.usufruct');
    });

    it('say what it saves, when it counts, and the figures behind it', () => {
        const { badges, rows } = words(way('gifts', {
            given: [{ personId: 'z', amount: 100 }], from: ['main', 'partner'], after: { count: 15, unit: 'years' }, cost: 4, fees: 3, tax: { before: 50, after: 20, saving: 30 }, partner: { before: 7, after: 9 },
        }));
        expect(badges).toEqual([{ id: 'saves', tone: 'positive', text: 'estate:savings.saves 30€' }, { id: 'after', tone: 'neutral', text: 'estate:savings.after.years 15' }]);
        expect(rows).toEqual([
            { label: 'estate:savings.from', value: 'tax:earnedIncome.you, Camille' }, { label: 'estate:savings.receives Zoe', value: '100€' },
            { label: 'estate:savings.partnerWithout Camille', value: '7€' }, { label: 'estate:savings.partnerThen Camille', value: '9€' },
            { label: 'estate:savings.taxWithoutIn.years 15', value: '50€' }, { label: 'estate:savings.taxThenIn.years 15', value: '20€', strong: true }, { label: 'estate:savings.cost', value: '4€' }, { label: 'estate:savings.fees', value: '3€' },
        ]);
    });

    it('say from when the tax is counted: at once, once it counts, or once the whole plan does', () => {
        const taxRows = (over: Partial<EstateSaving>): string[] => words(way('gifts', { tax: { before: 50, after: 20, saving: 30 }, ...over })).rows.map(({ label }) => label);
        expect(taxRows({})).toEqual(['estate:savings.taxWithout', 'estate:savings.taxThen']);
        expect(taxRows({ after: { count: 3, unit: 'months' } })).toEqual(['estate:savings.taxWithoutIn.months 3', 'estate:savings.taxThenIn.months 3']);
        expect(taxRows({ after: { count: 3, unit: 'months' }, taxIn: { count: 15, unit: 'years' } })).toEqual(['estate:savings.taxWithoutIn.years 15', 'estate:savings.taxThenIn.years 15']);
    });

    it('say when it is open, and that a law is not in force yet', () => {
        expect(words(way('reducedGift', { period: { start: '2027-01-01', end: '2027-12-31', pending: true } })).badges).toEqual([
            { id: 'pending', tone: 'warning', text: 'estate:savings.pending' }, { id: 'during', tone: 'neutral', text: 'estate:savings.during on 2027-01-01,on 2027-12-31' },
        ]);
        expect(words(way('reducedGift', { period: { start: '2027-01-01', end: '2027-12-31' } })).badges.map(({ id }) => id)).toEqual(['during']);
    });

    it('begins by waiting for a law that is not published yet', () => {
        const how = (period: EstateSaving['period']): string[] => words(way('reducedGift', { period })).how.map(line => line.trim());
        expect(how({ start: '2027-01-01', pending: true })).toEqual(['estate:savings.pendingHow', 'estate:savings.items.reducedGift.how']);
        expect(how({ start: '2027-01-01' })).toEqual(['estate:savings.items.reducedGift.how']);
    });

    it('say which other tax nobody will pay, beside the saving', () => {
        expect(words(way('giveGains', { avoids: 12 })).badges).toEqual([{ id: 'avoids', tone: 'positive', text: 'estate:savings.avoids 12€' }]);
        expect(words(way('giveGains', { avoids: 12, tax: { before: 9, after: 2, saving: 7 } })).badges.map(({ id }) => id)).toEqual(['saves', 'avoids']);
    });

    it('does not call a protection a saving', () => {
        const badgesOf = (saving: number, over: Partial<EstateSaving> = {}): string[] => words(way('marry', { tax: { before: 10, after: 10 - saving, saving }, partner: { before: 0, after: 5 }, ...over })).badges.map(({ id }) => id);
        expect(badgesOf(-6)).toEqual(['protects', 'costs']);
        expect(badgesOf(0)).toEqual(['protects']);
        expect(badgesOf(6, { given: [] })).toEqual(['saves', 'atOnce']);
        expect(words(way('inventory', { upTo: true, tax: { before: 10, after: 4, saving: 6 } })).badges[0].text).toBe('estate:savings.savesUpTo 6€');
    });
});

describe('what there is to say to pay less', () => {
    const { estate } = getJurisdiction('FR');
    const saver = (over: Partial<EstateFile> = {}): EstateFile => estateFile({ people: [child('a')], assets: worth(600_000), day: '2999-01-01', ...over });
    const idsOf = (ways: ReadonlyArray<{ id: string }>): string[] => ways.map(({ id }) => id);

    it('sets what fits the file apart from the rest of what the law allows', () => {
        const { tax, savings, others } = savingsOf(estate, saver(), 'main');
        expect(tax).toBeGreaterThan(0);
        expect(idsOf(savings)).toContain('allowance');
        expect(idsOf(others)).toContain('union');
        expect([...idsOf(savings), ...idsOf(others)].sort()).toEqual(idsOf(estate.ways('2999-01-01')).sort());
    });

    it('keeps only what can still be chosen once the death has happened', () => {
        const dead: Partial<EstateFile> = { day: '2026-03-01', assets: [asset('cash', 600_000)] };
        const { savings, others, plan, note } = savingsOf(estate, saver({ ...dead, aims: { effort: 'alone', giving: 'nothing' } }), 'main');
        expect([plan, note]).toEqual([null, 'savings.past']);
        // With its figures when it fits the file; nothing that had to be done before
        expect(idsOf(savings)).toEqual(['inventory', 'payLater']);
        expect(savings[0].tax?.saving).toBeGreaterThan(0);
        expect(savings[1].here).toBeDefined();
        expect(idsOf(others)).toEqual(['giveUp']);
        // What a family with a business, or with woods, can still commit to
        const firm = savingsOf(estate, saver({ ...dead, assets: [asset('firm', 600_000, { kind: 'business' })] }), 'main');
        expect(idsOf(firm.savings)).toContain('business');
        expect(idsOf(firm.others)).toEqual(['giveUp']);
        // A spouse still chooses their share
        const couple = savingsOf(estate, saver({ ...dead, union: 'married', partner: { birthDate: '1960-01-01' } }), 'main');
        expect([...idsOf(couple.savings), ...idsOf(couple.others)].sort()).toEqual(['giveUp', 'inventory', 'payLater', 'spouseShare']);
    });

    it('says what the plan waits for, or finds', () => {
        const noteOf = (over: Partial<EstateFile>): string => savingsOf(estate, saver(over), 'main').note;
        expect(noteOf({})).toBe('plan.ask');
        expect(noteOf({ aims: { effort: 'alone' } })).toBe('plan.ask');
        expect(noteOf({ aims: { effort: 'alone', giving: 'for_good' } })).toBe('plan.askKeep');
        expect(noteOf({ aims: { effort: 'alone', giving: 'for_good', keep: 0 } })).toBe('plan.intro');
        expect(noteOf({ assets: [asset('flat', 300_000, { kind: 'property' })], aims: { effort: 'alone', giving: 'nothing' } })).toBe('plan.none');
        expect(noteOf({ assets: worth(1_000) })).toBe('plan.noTax');
        expect(noteOf({ assets: worth(1_000), aims: { effort: 'alone', giving: 'nothing' } })).toBe('plan.noTax');
        // Nothing to pay, but someone to protect
        expect(noteOf({ assets: worth(1_000), union: 'civil_partnership', partner: { name: 'Camille' } })).toBe('plan.ask');
    });
});

describe('the words of each kind of thing', () => {
    const { estate: spec } = getJurisdiction('FR');
    const wordsOf = (over: Partial<EstateFile> = {}): ReturnType<typeof kindsWords> => {
        const item = household({ union: 'single', partner: undefined, people: [child('a', { name: 'Ana' })], ...over });
        return kindsWords(item, 'main', savingsOf(spec, item.file, 'main'), textOf(item));
    };
    const ways = ({ ways: said }: KindWords): Array<[string, string]> => said.map(({ title, effect = '' }) => [title.replace(/^.*estate:savings.items\.(\w+)\.title.*$/, '$1'), effect]);
    const owned = { assets: [asset('cash', 60_000), asset('flat', 300_000, { kind: 'property', label: 'Flat' }), asset('coins', 40_000, { kind: 'crypto', gain: 20_000 })] };

    it('say what the file holds of it, the tax it adds, what becomes of it and the trap to avoid', () => {
        const [first] = wordsOf(owned).owned;
        expect(first).toMatchObject({ kind: 'property', name: 'estate:kinds.FR.property.name', death: 'estate:kinds.FR.property.death ', avoid: 'estate:kinds.FR.property.avoid ' });
        // 318,500 taxed with the furniture: 61,894; 3,500 without the flat: 175
        expect([first.value, first.tax]).toEqual([300_000, 61_719]);
        expect(first.officialUrl).toMatch(/^https:/);
        expect(wordsOf(owned).owned.map(({ kind }) => kind)).toEqual(['property', 'savings', 'crypto']);
    });

    it('list what can be done with it, what is worked out for the file first, with what it saves', () => {
        const [property, savings, crypto] = wordsOf(owned).owned.map(ways);
        expect(property[0]).toEqual(['bare', expect.stringMatching(/^estate:savings.saves \d+.* · estate:savings.after.months 3$/)]);
        expect(property.at(-1)).toEqual(['sharedGift', '']);
        expect(savings.map(([title]) => title)).toContain('allowance');
        // Another tax avoided is said too
        expect(crypto.find(([title]) => title === 'giveGains')?.[1]).toContain('estate:savings.avoids');
    });

    it('leave a solution to the things it is about', () => {
        const home = asset('house', 300_000, { kind: 'home', label: 'House' });
        const { owned: [one, other] } = wordsOf({ assets: [home, asset('flat', 200_000, { kind: 'property', label: 'Flat' })] });
        const about = (words: KindWords): string[] => words.ways.map(({ title }) => title).filter(title => title.includes('titleAbout'));
        expect(about(one).join()).toContain('House');
        expect(about(one).join()).not.toContain('Flat');
        expect(about(other).join()).toContain('Flat');
    });

    it('explain the kinds the file does not hold, without figures', () => {
        const { others } = wordsOf(owned);
        expect(others.map(({ kind }) => kind)).toEqual(['home', 'investments', 'tax_free', 'business', 'farmland', 'woodland', 'movables', 'other', 'life_insurance', 'pension', 'pension_account']);
        expect(others.filter(({ value, tax }) => value || tax)).toEqual([]);
        // What saves tax on something else of the file says nothing here
        expect(ways(others[3])).toEqual([['payLater', ''], ['business', ''], ['businessGift', '']]);
        expect(ways(others[1])).toContainEqual(['allowance', '']);
        // Their own years: a relief whose figures are not known is left out
        expect(wordsOf({ ...owned, day: '2030-01-01' }).others.length).toBeGreaterThan(0);
    });
});

describe('the words of a plan', () => {
    const saving = (over: Partial<EstateSaving> = {}): EstateSaving => ({ id: 'gift', topic: 'gifts', effort: 'alone', giving: 'for_good', legalRef: '', officialUrl: '', ...over });
    const plan = (over: Partial<EstatePlan> = {}): EstatePlan => ({ today: 100, without: 100, then: 40, cost: 0, fees: 0, steps: [saving()], leftOut: [], ...over });
    const words = (over?: Partial<EstatePlan>, file: Partial<EstateFile> = {}) => {
        const item = household({ day: '2030-06-01', union: 'single', partner: undefined, ...file });
        return planWords(item, 'main', plan(over), textOf(item));
    };

    it('set the tax with the plan beside that of today', () => {
        expect(words()).toEqual({
            badges: [{ id: 'saves', tone: 'positive', text: 'estate:savings.saves 60€' }],
            taxes: [{ label: 'estate:savings.taxToday', value: '100€' }, { label: 'estate:plan.then', value: '40€', strong: true }],
            rows: [{ label: 'estate:savings.taxToday', value: '100€' }, { label: 'estate:plan.then', value: '40€', strong: true }], leftOut: [],
        });
        expect(words({}, { union: 'married', partner: { name: 'Camille' } }).rows[0].label).toBe('estate:savings.taxBoth');
    });

    it('say how old they would be once it counts in full, and what happens before', () => {
        const { badges, rows } = words({ after: { count: 15, unit: 'years' }, soon: 90, cost: 5, fees: 7 }, { main: { birthDate: '1950-01-01' } });
        expect(badges.map(({ id }) => id)).toEqual(['saves', 'after']);
        expect(rows.slice(1)).toEqual([
            { label: 'estate:plan.thenAt 15,95', value: '40€', strong: true }, { label: 'estate:savings.cost', value: '5€' }, { label: 'estate:plan.soon', value: '90€' }, { label: 'estate:savings.fees', value: '7€' },
        ]);
        expect(words({ after: { count: 15, unit: 'years' } }, { main: {} }).rows[1].label).toBe('estate:plan.thenIn.years 15');
        // Older gifts are forgotten by then: the saving is counted from there
        const older = words({ without: 80, after: { count: 15, unit: 'years' } }, { main: {} });
        expect(older.rows.map(({ label, value }) => `${label} ${value}`)).toEqual(['estate:savings.taxToday 100€', 'estate:plan.withoutIn.years 15 80€', 'estate:plan.thenIn.years 15 40€']);
        expect(older.badges[0].text).toBe('estate:savings.saves 40€');
        // On their own, for who only wants the essentials
        expect(older.taxes).toEqual(older.rows);
        expect(words({ after: { count: 15, unit: 'years' }, soon: 90, cost: 5, fees: 7 }).taxes).toHaveLength(2);
        expect(words({ after: { count: 3, unit: 'months' } }, { main: { birthDate: '1950-01-01' } }).rows[1].label).toBe('estate:plan.thenIn.months 3');
    });

    it('say what is left to pay later, when the plan counts before', () => {
        const later = { in: { count: 15, unit: 'years' as const }, without: 100, then: 10 };
        const { rows, taxes } = words({ after: { count: 3, unit: 'months' }, later, cost: 5 }, { main: { birthDate: '1950-01-01' } });
        expect(rows.slice(1)).toEqual([{ label: 'estate:plan.thenIn.months 3', value: '40€', strong: true }, { label: 'estate:plan.thenAt 15,95', value: '10€' }, { label: 'estate:savings.cost', value: '5€' }]);
        expect(taxes).toHaveLength(2);
        // The law changes by then, plan or not
        expect(words({ later: { ...later, without: 160 } }, { main: {} }).rows.slice(1).map(({ label, value }) => `${label} ${value}`))
            .toEqual(['estate:plan.then 40€', 'estate:plan.withoutIn.years 15 160€', 'estate:plan.thenIn.years 15 10€']);
    });

    it('say what the partner has with it, even when the tax goes up', () => {
        const { badges, rows } = words({ then: 130, partner: { before: 10, after: 60 } }, { union: 'married', partner: { name: 'Camille' } });
        expect(badges.map(({ text }) => text)).toEqual(['estate:savings.protects', 'estate:savings.costs 30€']);
        expect(rows.slice(-2)).toEqual([{ label: 'estate:plan.partnerWithout Camille', value: '10€' }, { label: 'estate:plan.partnerThen Camille', value: '60€' }]);
    });

    it('say why something is left out, and what it could have saved alone', () => {
        const { leftOut } = words({ leftOut: [
            { saving: saving({ id: 'bare', about: ['flat'], tax: { before: 9, after: 2, saving: 7 } }), why: 'effort' },
            { saving: saving({ id: 'gift', tax: { before: 9, after: 11, saving: -2 }, partner: { before: 0, after: 5 } }), why: 'tax' }, { saving: saving({ id: 'business' }), why: 'covered' },
        ] }, { assets: [asset('flat', 1, { label: 'Flat in Lyon' })] });
        expect(leftOut).toEqual([
            { key: 'bare-flat', title: 'estate:savings.titleAbout estate:savings.items.bare.title ,Flat in Lyon', why: 'estate:plan.why.effort', effect: 'estate:savings.saves 7€' },
            { key: 'gift', title: 'estate:savings.items.gift.title ', why: 'estate:plan.why.tax', effect: 'estate:savings.costs 2€' },
            { key: 'business', title: 'estate:savings.items.business.title ', why: 'estate:plan.why.covered' },
        ]);
    });

    it('tell apart two things that have no name', () => {
        const { leftOut } = words({ leftOut: ['one', 'two'].map(id => ({ saving: saving({ id: 'bare', about: [id] }), why: 'effort' as const })) }, { assets: ['one', 'two'].map(id => asset(id, 1, { label: '' })) });
        expect(leftOut[0].title).toBe(leftOut[1].title);
        expect(leftOut.map(({ key }) => key)).toEqual(['bare-one', 'bare-two']);
    });
});

describe('the words of a step after a death', () => {
    const task = { id: 'frDeclare', by: '2020-07-31', params: { months: 6 }, legalRef: 'CGI, art. 641', officialUrl: 'https://example.org' };
    const wordsOn = (day: string | undefined, by = task.by): object => {
        const item = { ...household({ ...(day ? { day } : {}) }), id: HOUSEHOLD_CASE };
        return taskWords(item.file, { ...task, by }, textOf(item));
    };

    it('say when it has to be done, and by which day once the death is known', () => {
        expect(wordsOn(undefined)).toEqual({ title: 'estate:after.items.frDeclare.title <6>', when: 'estate:after.items.frDeclare.when <6>', text: 'estate:after.items.frDeclare.text <6>' });
        expect(wordsOn('2020-01-31')).toMatchObject({ deadline: { passed: true, text: 'estate:after.passed on 2020-07-31' } });
        expect(wordsOn('2999-01-31', '2999-07-31')).toMatchObject({ deadline: { passed: false, text: 'estate:after.by on 2999-07-31' } });
    });
});

describe('what each country asks', () => {
    it.each(JURISDICTION_IDS)('%s gives the figures its questions mention', country => {
        const { questionParams } = getJurisdiction(country).estate;
        expect(Object.values(questionParams(DAY)).every(value => value > 0)).toBe(true);
    });

    it('takes them from the registry', () => {
        expect(getJurisdiction('FR').estate.questionParams(DAY)).toEqual({ giftYears: 15, lateAge: 70, togetherYears: 5, siblingAge: 50 });
        expect(getJurisdiction('UK').estate.questionParams(DAY)).toEqual({ giftYears: 7 });
        expect(getJurisdiction('UK').estate.questions).toEqual(['spouseLegacy', 'unusedBands']);
        expect(getJurisdiction('FR').estate.questions).toEqual(['disabled', 'livesElsewhere', 'spared', 'familyCash', 'extra', 'contributions', 'split']);
    });
});
