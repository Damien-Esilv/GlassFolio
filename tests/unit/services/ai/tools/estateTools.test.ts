/** Estates for the assistant and MCP clients (Epic E60 — TGLA-436): the figures of the page, in its words. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FiscalProfile } from '../../../../../src/types/types.backend';

const stored = vi.hoisted(() => ({ user: null as { id: string; preferences: { fiscalProfile?: unknown } } | null }));
const held = vi.hoisted(() => ({ positions: vi.fn(), loans: vi.fn() }));
vi.mock('../../../../../src/services/repositories', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/repositories')>();
    return { ...actual, userRepository: { ...actual.userRepository, getUser: async () => stored.user } };
});
vi.mock('../../../../../src/services/portfolioService', () => ({ portfolioService: { getPositions: held.positions } }));
vi.mock('../../../../../src/services/liabilities/liabilityService', () => ({ liabilityService: { list: held.loans } }));
vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));

import '../../../../../src/services/tax/taxI18n';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../../src/services/ai/tools';
import { currencyService } from '../../../../../src/services/currencyService';
import { db } from '../../../../../src/services/db';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { estimateEstate, totalTax } from '../../../../../src/services/tax/estate/estate';
import { estateDay, estateService, type EstateCase } from '../../../../../src/services/tax/estate/estateService';
import { emptyHouseholdYear, PARTNER_ID } from '../../../../../src/services/tax/household/household';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../../src/services/tax/household/householdService';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import type { Account } from '../../../../../src/types/types.backend';

const profile = (jurisdiction: 'FR' | 'UK'): FiscalProfile => ({ jurisdiction, byJurisdiction: {} } as FiscalProfile);
const run = async <T = Record<string, unknown>>(name: string, params: Record<string, unknown> = {}, language: 'en' | 'fr' = 'en'): Promise<T> => await aiToolRegistry.getTool(name)!.execute(params, { language }) as T;
const read = async (params: Record<string, unknown>, language: 'en' | 'fr' = 'fr'): Promise<string[]> =>
    (await aiToolRegistry.getTool('save_estate')!.preview!(params, { language })).map(({ label, values }) => `${label} : ${values.join(' | ')}`);
const files = (jurisdiction: 'FR' | 'UK' = 'FR'): Promise<EstateCase[]> => estateService.list({ jurisdiction });
/** Neither a key nor a hole in a sentence */
const LEAKS = /\{\{|undefined|NaN|\b(?:estate|tax|ai):[a-zA-Z]/;

type Estimate = { who: string; tax: number; files: Array<{ who: string; name: string }>; file: Record<string, Array<Record<string, unknown>>>; deaths: Array<{ of: string; tax: number; heirs: Array<Record<string, unknown>>; notes: string[] }>; afterDeath?: unknown[] };
type Saved = { success: true; who: string; estimate: Estimate };

beforeEach(() => {
    localStorage.clear();
    appStorage.removeItem('glassfolio_estate');
    aiToolRegistry.clear();
    registerAllStandardTools();
    stored.user = { id: 'u', preferences: { fiscalProfile: profile('FR') } };
    const year = String(new Date().getFullYear());
    const couple = { ...emptyHouseholdYear(), status: 'married', birthDate: '1960-02-03', dependants: [{ memberId: 'lou', childOf: 'both' }] };
    appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({
        version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Alex', birthDate: '1962-05-06' }, { id: 'lou', relation: 'child', name: 'Lou', birthDate: '1995-03-04' }], years: { [`FR:${year}`]: couple },
    }));
    vi.spyOn(db, 'getAccounts').mockReturnValue([{ id: 'cto', instituteId: 'bank', name: 'CTO', type: 'investment', defaultCurrency: 'EUR', wrapperType: 'CTO' } as Account]);
    vi.spyOn(db, 'getInstitutes').mockReturnValue([{ id: 'bank', name: 'Bank' }] as never);
    vi.spyOn(db, 'getInstruments').mockReturnValue([]);
    vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([]);
    vi.spyOn(currencyService, 'getExchangeRates').mockResolvedValue({ EUR: 1, GBP: 1 });
    held.positions.mockResolvedValue([{ id: 'p', symbol: 'cto', instrument: 'cto', accountId: 'cto', marketValue: 900_000, unrealizedPL: 0, currency: 'EUR', type: 'Stock' }]);
    held.loans.mockResolvedValue([{ liability: { id: 'loan', name: 'Home loan', currency: 'EUR' }, remainingShare: 50_000 }]);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('estimate_estate', () => {
    it('gives the figures of the page, up to the death of the survivor', async () => {
        const result = await run<Estimate>('estimate_estate');
        const [{ file }] = await files();
        expect(result).toMatchObject({ country: 'FR', currency: 'EUR', who: 'household:main', name: 'You', happened: false, dayOfDeath: estateDay(file), officialCalculator: 'https://www.service-public.gouv.fr/simulateur/calcul/droits-succession' });
        expect(result.tax).toBeGreaterThan(0);
        expect(result.tax).toBe(totalTax(estimateEstate(getJurisdiction('FR').estate, file, 'main', estateDay(file))));
        expect(result.deaths.map(({ of }) => of)).toEqual(['You', 'Alex']);
        expect(result.deaths[1].heirs).toEqual([expect.objectContaining({ name: 'Lou', receives: expect.any(Number), tax: expect.any(Number), keeps: expect.any(Number), calculation: expect.arrayContaining([{ label: expect.any(String), amount: expect.any(Number) }]) })]);
        expect(result).not.toHaveProperty('afterDeath');
        expect(JSON.stringify(result)).not.toMatch(LEAKS);
    });

    it('returns what is in the file, as save_estate takes it', async () => {
        const { file, files: addresses } = await run<Estimate>('estimate_estate');
        expect(addresses).toEqual([{ who: 'household:main', name: 'You' }, { who: 'household:partner', name: 'Alex' }]);
        expect(file).toMatchObject({
            union: 'married', regime: 'community', partner: { name: 'Alex' }, leftToPartner: 'usufruct', leftToPartnerChoices: expect.arrayContaining(['usufruct', 'everything']),
            people: [{ id: 'lou', name: 'Lou', relation: 'child', of: 'both' }], assets: [{ id: 'cto', label: 'Bank · CTO', kind: 'investments', value: 900_000, owner: 'both' }], debts: [{ id: 'loan', label: 'Home loan', amount: 50_000, owner: 'both' }],
        });
        const saved = await run<Saved>('save_estate', { assets: [{ id: 'cto', remove: true }] });
        expect(saved.estimate.file.leftOut).toEqual([{ list: 'assets', id: 'cto', name: 'Bank · CTO' }]);
    });

    it('lists what to do after a death when it happened, or on demand', async () => {
        const { afterDeath } = await run<Estimate>('estimate_estate', { afterDeath: true }, 'fr');
        expect(afterDeath![0]).toMatchObject({ title: 'Déclarer le décès à la mairie', when: expect.any(String), what: expect.any(String), officialUrl: expect.stringMatching(/^https:/) });
        expect(JSON.stringify(afterDeath)).not.toMatch(LEAKS);
        await run('save_estate', { day: '2026-01-10' });
        const later = await run<Estimate & { happened: boolean }>('estimate_estate');
        expect(later.happened).toBe(true);
        expect(later.afterDeath).toContainEqual(expect.objectContaining({ by: '2026-07-10', late: true }));
    });

    it('answers for a relative, and says who is known otherwise', async () => {
        const { who } = await run<Saved>('save_estate', { newRelative: { name: 'Monique', tie: 'parent' }, assets: [{ kind: 'savings', label: 'Livret', value: 300_000 }] });
        const result = await run<Estimate & { name: string }>('estimate_estate', { who }, 'fr');
        expect(result.name).toBe('Monique');
        expect(result.deaths[0].heirs[0]).toMatchObject({ name: 'Vous', isTheUser: true });
        expect(await run('estimate_estate', { who: 'nobody' })).toEqual({ success: false, error: 'unknown_person', known: [{ who: 'household:main', name: 'You' }, { who: 'household:partner', name: 'Alex' }, { who, name: 'Monique' }] });
    });

    it('needs a tax country', async () => {
        stored.user = { id: 'u', preferences: {} };
        for (const name of ['estimate_estate', 'compare_estate_savings', 'save_estate']) expect(await run(name), name).toEqual({ success: false, error: 'profile_missing' });
    });
});

describe('compare_estate_savings', () => {
    it('says what each way saves, asks and takes away, and saves nothing', async () => {
        const before = await files();
        const result = await run<{ taxToday: number; ways: Array<Record<string, unknown>>; note: string; saved: boolean }>('compare_estate_savings', {}, 'fr');
        expect(result).toMatchObject({ who: 'household:main', name: 'Vous', currency: 'EUR', saved: false });
        expect(result.ways.length).toBeGreaterThan(1);
        const [best, next] = result.ways as Array<{ saving: number; taxWithout: number; taxAfter: number }>;
        expect(best.saving).toBeGreaterThanOrEqual(next.saving);
        // Both on the day it counts, which is not always today
        expect(best.taxAfter).toBeCloseTo(best.taxWithout - best.saving, 0);
        expect(result.ways[0]).toMatchObject({ title: expect.any(String), explanation: expect.any(String), how: expect.any(Array), givesUp: expect.any(String), effects: [expect.stringMatching(/^Économie : /), expect.any(String)], legalRef: expect.any(String), officialUrl: expect.stringMatching(/^https:/) });
        expect(JSON.stringify(result)).not.toMatch(LEAKS);
        expect(await files()).toEqual(before);
    });

    it('says why there is nothing to compare', async () => {
        const { who } = await run<Saved>('save_estate', { newRelative: { name: 'Monique', tie: 'parent' } });
        expect(await run('compare_estate_savings', { who })).toMatchObject({ taxToday: 0, ways: [], note: 'There is no tax to pay with these figures.' });
        await run('save_estate', { who, day: '2026-01-10' });
        // What the heirs can still choose, with its figures once there is a tax
        const choices = async (): Promise<Array<{ title: string; saving?: number; explanation: string }>> => {
            const { ways, note } = await run<{ ways: Array<{ title: string; saving?: number; explanation: string }>; note: string }>('compare_estate_savings', { who });
            expect(note).toMatch(/already happened/);
            return ways;
        };
        const titles = ['Make an inventory of the furniture', 'Refuse an inheritance and leave it to your children', 'Pay the duties in several times'];
        expect((await choices()).map(({ title }) => title)).toEqual(titles);
        await run('save_estate', { who, assets: [{ kind: 'savings', value: 300_000 }] });
        const ways = await choices();
        expect(ways.map(({ title }) => title)).toEqual([titles[0], titles[2], titles[1]]);
        expect(ways[0].saving).toBeGreaterThan(0);
        expect(ways[1].explanation).toMatch(/€[\d,]+/);
    });

    it('gives a plan once they said what they are ready to do, and why the rest is not in it', async () => {
        type Compared = { taxToday: number; note: string; choices?: unknown[]; plan?: { taxAfter: number; figures: Array<{ label: string }>; steps: Array<Record<string, unknown>>; leftOut: Array<Record<string, string>> } };
        const asked = await run<Compared>('compare_estate_savings');
        expect(asked.note).toBe('Answer the questions to get a detailed plan.');
        expect(asked).not.toHaveProperty('plan');

        await run('save_estate', { aims: { effort: 'alone', giving: 'for_good', keep: 100_000 } });
        const result = await run<Compared>('compare_estate_savings', {}, 'fr');
        const { taxToday, choices, plan } = result;
        expect(choices).toContainEqual({ label: 'Quel effort est possible ?', value: 'Facile' });
        expect(plan!.taxAfter).toBeLessThan(taxToday);
        expect(plan!.figures[0].label).toBe("Impôt aujourd'hui, pour les deux décès");
        expect(plan!.steps[0]).toMatchObject({ title: 'Donner dès maintenant, sans impôt', level: 'Facile', how: expect.any(Array), givesUp: expect.any(String), officialUrl: expect.stringMatching(/^https:/) });
        expect(plan!.leftOut).toEqual([
            { title: 'Donner un compte-titres et en garder les revenus : Bank · CTO', why: "Demande plus d'effort", effect: expect.stringMatching(/^Économie : [\d\s]+€$/) },
            { title: "Faire l'inventaire des meubles", why: "Demande plus d'effort", effect: expect.stringMatching(/^Économie : jusqu'à /) },
        ]);
        expect(JSON.stringify(result)).not.toMatch(LEAKS);
    });

    it('says which dates change something, and what each is worth', async () => {
        const [{ file }] = await files();
        const year = new Date().getFullYear();
        await run('save_estate', { gifts: [{ personId: file.people[0].id, date: `${year - 14}-12-31`, amount: 100_000 }] });
        const { nextDates } = await run<{ nextDates: Array<Record<string, unknown>> }>('compare_estate_savings', {}, 'fr');
        expect(nextDates).toContainEqual({
            title: 'Don sans impôt pour Lou : de nouveau possible', what: expect.stringContaining('à nouveau sans impôt'), since: `${year + 1}-12-31`,
            worth: [expect.stringMatching(/^Économie possible : .*, qui compte après 15 ans$/), expect.stringMatching(/^Impôt en cas de décès : /)], officialUrl: expect.stringMatching(/^https:/),
        });
        expect(nextDates).toContainEqual(expect.objectContaining({ by: '2033-05-05', title: "Donner en gardant l'usage : avant 71 ans (Alex)" }));
        expect(JSON.stringify(nextDates)).not.toMatch(LEAKS);
    });

    it('says what each kind of asset adds to the tax, the trap to avoid and what can be done with it', async () => {
        type Kind = { name: string; value?: number; addsTax?: number; atDeath: string; trap: string; ways: Array<{ title: string; effect?: string }> };
        const { byKind, otherKinds, taxToday } = await run<{ byKind: Kind[]; otherKinds?: Kind[]; taxToday: number }>('compare_estate_savings');
        expect(byKind).toEqual([{
            kind: 'investments', name: 'Securities account and other investments', value: 900_000, addsTax: taxToday, atDeath: expect.stringContaining('wipes out the tax on gains'), trap: expect.any(String),
            ways: expect.arrayContaining([{ title: 'Give now, without tax', effect: expect.stringMatching(/^Saves €/) }]), legalRef: expect.any(String), officialUrl: expect.stringMatching(/^https:/),
        }]);
        expect(otherKinds).toBeUndefined();
        const all = await run<{ otherKinds: Kind[] }>('compare_estate_savings', { all: true });
        expect(all.otherKinds.find(({ name }) => name === 'Business')).toMatchObject({ atDeath: expect.stringContaining('Dutreil') });
        expect(all.otherKinds.filter(({ value, addsTax }) => value !== undefined || addsTax !== undefined)).toEqual([]);
        // The heirs have nothing to prepare any more
        await run('save_estate', { day: '2026-01-10' });
        const past = await run('compare_estate_savings', { all: true });
        expect([past.byKind, past.otherKinds, past.nextDates]).toEqual([undefined, undefined, undefined]);
    });

    it('explains everything the law allows on demand', async () => {
        type Compared = { ways: Array<{ title: string }>; otherWays?: Array<{ title: string; level: string }> };
        expect(await run('compare_estate_savings')).not.toHaveProperty('otherWays');
        const { ways, otherWays } = await run<Compared>('compare_estate_savings', { all: true });
        expect(otherWays).toContainEqual(expect.objectContaining({ title: 'Put the properties in a family company (SCI)', level: 'Hard', explanation: expect.any(String), givesUp: expect.any(String) }));
        expect(otherWays!.filter(({ title }) => ways.some(way => way.title === title))).toEqual([]);
        expect(JSON.stringify(otherWays)).not.toMatch(LEAKS);
    });
});

describe('save_estate', () => {
    it('changes only what is given, and answers with what it changes', async () => {
        const before = await run<Estimate>('estimate_estate');
        const saved = await run<Saved>('save_estate', { gifts: [{ personId: 'Lou', date: '2024-05-01', amount: 80_000 }], assets: [{ label: 'Flat', kind: 'home', value: 300_000 }] });
        expect(saved).toMatchObject({ success: true, who: 'household:main' });
        expect(saved.estimate.tax).toBeGreaterThan(before.tax);
        const [{ file, known }] = await files();
        expect(file.gifts).toEqual([{ id: expect.any(String), personId: 'lou', date: '2024-05-01', amount: 80_000 }]);
        expect(file.assets).toEqual([known.assets[0], { id: expect.any(String), label: 'Flat', kind: 'home', value: 300_000 }]);
        // The will and the gifts are those of the person the call is about
        await run('save_estate', { who: 'household:partner', gifts: [{ personId: 'lou', date: '2023-05-01', amount: 5 }], leftToPartner: 'quarter' });
        const [{ file: later }] = await files();
        expect(later.gifts[1]).toMatchObject({ from: 'partner', amount: 5 });
        expect(later.wishes).toEqual({ partner: { partner: 'quarter' } });
    });

    it('takes what the law wants to know about each kind of thing, and drops it where it means nothing', async () => {
        await run('save_estate', {
            assets: [{ label: 'Shares', kind: 'investments', value: 50_000, gain: 20_000, committed: true }, { label: 'Workshop', kind: 'business', value: 90_000, committed: true, gain: 5 }],
            contracts: [{ label: 'Life', kind: 'life_insurance', value: 40_000, split: true }],
        });
        const [{ file }] = await files();
        const idless = file.assets.slice(1).map(({ id: _id, ...asset }) => asset);
        expect(idless).toEqual([{ label: 'Shares', kind: 'investments', value: 50_000, gain: 20_000 }, { label: 'Workshop', kind: 'business', value: 90_000, committed: true }]);
        expect(file.contracts[0]).toMatchObject({ split: true });
        const { file: said } = await run<Estimate>('estimate_estate');
        expect(said).toMatchObject({ assets: [{ id: 'cto' }, { gain: 20_000 }, { committed: true }], contracts: [{ split: true }] });
    });

    it('opens the file of a relative at once with what is known of them, or not at all', async () => {
        const refused = await run('save_estate', { newRelative: { name: 'Monique', tie: 'grandparent', birthDate: '1940-01-02' }, assets: [{ kind: 'castle', value: 1 }] });
        expect(refused).toMatchObject({ success: false, error: 'invalid_choice', message: 'A choice is not valid.' });
        expect(await files()).toHaveLength(1);
        expect(await run('save_estate', { newRelative: { name: ' ', tie: 'parent' } })).toMatchObject({ success: false, error: 'missing_name' });
        expect(await run('save_estate', { newRelative: { name: 'Monique', tie: 'boss' } })).toMatchObject({ success: false, error: 'invalid_choice', supported: expect.arrayContaining(['parent', 'grandparent']) });
        const { who } = await run<Saved>('save_estate', { newRelative: { name: 'Monique', tie: 'grandparent', birthDate: '1940-01-02' }, union: 'widowed', assets: [{ label: 'House', kind: 'home', value: 250_000 }] });
        const [, { id, file, self }] = await files();
        expect(who).toBe(`${id}:main`);
        expect(file).toMatchObject({ main: { name: 'Monique', birthDate: '1940-01-02' }, union: 'widowed', assets: [{ label: 'House', value: 250_000 }], people: [{ relation: 'child' }, { id: self, relation: 'grandchild' }] });
    });

    it('deletes the file of a relative, or goes back to what the app knows', async () => {
        const { who } = await run<Saved>('save_estate', { newRelative: { name: 'Monique', tie: 'parent' } });
        expect(await run('save_estate', { who, remove: true })).toEqual({ success: true, removed: who });
        expect(await files()).toHaveLength(1);
        await run('save_estate', { regime: 'separation' });
        expect(await run('save_estate', { remove: true })).toEqual({ success: true, removed: 'household:main' });
        const [{ file, known }] = await files();
        expect(file).toEqual(known);
    });

    it('says what is wrong in words, with what would fit', async () => {
        expect(await run('save_estate', { gifts: [{ personId: 'Ghost', date: '2024-05-01', amount: 1 }] }, 'fr')).toEqual({
            success: false, error: 'missing_person', message: 'Choisissez une personne.', at: 'Ghost', known: [{ id: 'lou', name: 'Lou' }, { id: 'partner', name: 'Alex' }],
        });
        expect(await run('save_estate', { debts: [{ label: 'Car', amount: 1, assetId: 'Boat' }] })).toMatchObject({ error: 'missing_asset', at: 'Boat', known: [{ id: 'cto', name: 'Bank · CTO' }] });
        expect(await run('save_estate', { leftToPartner: 'nothing' })).toMatchObject({ error: 'invalid_choice', at: 'leftToPartner', choices: { leftToPartner: expect.arrayContaining(['usufruct', 'everything']), assetKinds: expect.arrayContaining(['home']), regimes: ['community', 'separation', 'universal'] } });
        expect(await run('save_estate', { assets: [{ id: 'cto', value: -5 }] })).toMatchObject({ error: 'invalid_amount', message: 'An amount is not valid.' });
        expect(await run('save_estate', { assets: [{ id: 'ghost', value: 5 }] })).toEqual({ success: false, error: 'not_found', at: 'ghost' });
        expect(await run('save_estate', { who: 'ghost:main', union: 'single' })).toMatchObject({ error: 'unknown_person' });
    });

    it('keeps what they are ready to do', async () => {
        const { estimate } = await run<Saved>('save_estate', { aims: { effort: 'alone', giving: 'for_good' } });
        expect(estimate.file.aims).toEqual({ effort: 'alone', giving: 'for_good' });
        await run('save_estate', { aims: { keep: 0 } });
        expect((await files())[0].file.aims).toEqual({ effort: 'alone', giving: 'for_good', keep: 0 });
        expect(await run('save_estate', { aims: { effort: 'huge' } })).toMatchObject({ success: false, error: 'invalid_choice', choices: { efforts: ['alone', 'professional', 'structure'], givings: ['nothing', 'keep_use', 'for_good'] } });
    });

    it('works in the United Kingdom', async () => {
        stored.user = { id: 'u', preferences: { fiscalProfile: profile('UK') } };
        const { estimate } = await run<Saved>('save_estate', { union: 'widowed', people: [{ name: 'Tom', relation: 'child' }], assets: [{ label: 'House', kind: 'home', value: 800_000 }], unusedBands: { threshold: 1 } });
        expect(estimate).toMatchObject({ country: 'UK', currency: 'GBP', disclaimer: expect.stringContaining('solicitor') });
        expect(estimate.file).toMatchObject({ unusedBands: { threshold: 1, home: 0 } });
        expect((await files('UK'))[0].file.people.at(-1)).toMatchObject({ name: 'Tom', relation: 'child' });
    });
});

describe('the approval of a change to an estate', () => {
    it('is always asked', () => {
        expect(aiToolRegistry.getTool('save_estate')?.requiresConfirmation).toBe(true);
        for (const name of ['estimate_estate', 'compare_estate_savings']) expect(aiToolRegistry.getTool(name)?.requiresConfirmation, name).toBeFalsy();
    });

    it('is read in the words of the page, people and things by their name', async () => {
        expect(await read({
            union: 'married', regime: 'separation', day: '2027-03-01', people: [{ name: 'Noé', relation: 'child', of: 'both', birthDate: '2001-02-03' }, { id: 'lou', disabled: true }],
            assets: [{ id: 'cto', value: 910_000, owner: 'partner' }, { label: 'Maison', kind: 'home', value: 300_000 }], debts: [{ id: 'loan', remove: true }],
        })).toEqual([
            'Situation de famille : Marié(e)', 'Contrat de mariage : Séparation de biens', 'Date du décès : 1er mars 2027',
            "Famille : Prénom: Noé · Lien de famille: Enfant · Enfant de: Les deux · Date de naissance: 3 févr. 2001 | Lou · Handicap qui l'empêche de travailler normalement: Oui",
            expect.stringMatching(/^Biens et comptes : Bank · CTO · Valeur: 910\s000\s€ · À qui: Alex \| Nom: Maison · Type: Logement principal · Valeur: 300\s000\s€$/),
            'Dettes : Home loan · Supprimer: Oui',
        ]);
        expect(await read({
            who: 'household:partner', leftToPartner: 'everything', gifts: [{ personId: 'lou', date: '2020-01-02', amount: 7, extra: true }], legacies: [{ personId: 'Lou', share: 0.125 }, { personId: 'partner', assetId: 'cto' }],
            contracts: [{ kind: 'life_insurance', label: 'Vie', value: 5, holder: 'partner', beneficiaries: [{ personId: 'lou', share: 0.5 }, { personId: 'partner', share: 0.5 }] }],
        })).toEqual([
            'Pour qui ? : Alex', 'Part laissée au conjoint : Le plus possible en pleine propriété', expect.stringMatching(/^Dons déjà faits : À qui: Lou · Date du don: 2 janv. 2020 · Montant: 7\s€ · Donné en plus de sa part: Oui$/),
            'Legs : À qui: Lou · Part (%): 12,5 | À qui: Vous · Quel bien: Bank · CTO',
            expect.stringMatching(/^Assurance vie et retraite : Type: Assurance vie · Nom: Vie · Valeur: 5\s€ · À qui: Alex · Qui reçoit \? Lou \(50\s%\), Vous \(50\s%\)$/),
        ]);
    });

    it('asks what the law wants to know about a thing in the words of the page', async () => {
        const [assets, contracts] = await read({
            assets: [{ label: 'Actions', kind: 'investments', value: 9, gain: 4 }, { label: 'Atelier', kind: 'business', value: 5, committed: true }, { id: 'cto', committed: true }],
            contracts: [{ kind: 'life_insurance', label: 'Vie', value: 5, split: true }],
        });
        expect(assets).toMatch(/Valeur: 9\s€ · Gain depuis l'achat: 4\s€ \| [^|]*Un pacte Dutreil est signé, ou le sera: Oui \| Bank · CTO · engagement signé: Oui$/);
        expect(contracts).toMatch(/Le conjoint en a l'usage, les enfants le reste: Oui$/);
    });

    it('shows what they are ready to do as the questions of the page', async () => {
        expect(await read({ aims: { effort: 'structure', giving: 'keep_use', keep: 20_000, first: 'partner' } })).toEqual([
            expect.stringMatching(/^Les choix : Quel effort est possible \? Difficile · Que peut-on donner dès maintenant \? Un bien, en gardant son usage · Épargne à garder de côté: 20\s000\s€ · Le plus important: Laisser le plus au partenaire$/),
        ]);
    });

    it('shows a fact that is taken away, a file that is deleted, and hides nothing it does not know', async () => {
        expect(await read({ day: '', people: [{ id: 'lou', birthDate: '' }] })).toEqual(['Date du décès : —', 'Famille : Lou · Date de naissance: —']);
        expect(await read({ remove: true })).toEqual(['Effacer mes corrections : Oui']);
        const { who } = await run<Saved>('save_estate', { newRelative: { name: 'Monique', tie: 'parent' } });
        expect(await read({ who, remove: true })).toEqual(['Pour qui ? : Monique', 'Supprimer le dossier de Monique : Oui']);
        expect(await read({ surprise: { deep: 'value' }, assets: [{ id: 'ghost', value: 1 }], gifts: [{ personId: 'Ghost' }] })).toEqual(['surprise : deep: value', expect.stringMatching(/^Biens et comptes : ghost · Valeur: 1\s€$/), 'Dons déjà faits : À qui: Ghost']);
    });

    it('names the partner of the relative, not the one of the user', async () => {
        expect(await read({ newRelative: { name: 'Monique', tie: 'parent' }, union: 'married', partner: { name: 'Paul' }, assets: [{ label: 'Maison', kind: 'home', value: 1, owner: 'partner' }] })).toEqual([
            'Un dossier pour un proche : Prénom: Monique · Cette personne est: Votre père ou votre mère', 'Situation de famille : Marié(e)', 'Conjoint de Monique : Prénom: Paul', expect.stringMatching(/À qui: Conjoint de Monique$/),
        ]);
    });

    it('has words in both languages for every parameter', async () => {
        interface Schema { type?: string; properties?: Record<string, Schema>; items?: Schema }
        const sample = ({ type, properties, items }: Schema): unknown => (properties ? Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, sample(value)])) : items ? [sample(items)] : type === 'number' ? 1 : type === 'boolean' ? true : 'x');
        const tool = aiToolRegistry.getTool('save_estate')!;
        const params = sample(tool.parameters as Schema) as Record<string, unknown>;
        const namesIn = (value: unknown): string[] => (typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, part]) => [key, ...namesIn(part)]) : []);
        // The places in a list are not names
        const names = new Set(namesIn(params).filter(name => Number.isNaN(Number(name))));
        expect(names.size).toBeGreaterThan(40);
        for (const language of ['en', 'fr'] as const) {
            const said = (await read(params, language)).join('\n');
            expect(said).not.toMatch(LEAKS);
            expect(said.split(/\n| · | : |: | \| |, /).filter(part => names.has(part)), language).toEqual([]);
        }
    });
});
