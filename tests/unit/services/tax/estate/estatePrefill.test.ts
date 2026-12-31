/** What the app already knows of a household's estate (Epic E60 — TGLA-432). */
import { describe, expect, it } from 'vitest';
import { emptyHouseholdYear, JOINT_ID, PARTNER_ID, type HouseholdMember, type HouseholdYear } from '../../../../../src/services/tax/household/household';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import type { EstateFile } from '../../../../../src/services/tax/estate/estate';
import { knownEstate, type HouseholdFacts, type KnownHolding } from '../../../../../src/services/tax/estate/estatePrefill';
import type { Account } from '../../../../../src/types/types.backend';
import { DAY } from './estateFiles';

const members: HouseholdMember[] = [
    { id: PARTNER_ID, relation: 'partner', name: 'Camille', birthDate: '1987-09-02' }, { id: 'jules', relation: 'child', name: 'Jules', birthDate: '2013-03-21' }, { id: 'gran', relation: 'other', name: 'Odette' },
];
const married: HouseholdYear = { ...emptyHouseholdYear(), status: 'married', birthDate: '1950-05-14', dependants: [{ memberId: 'jules', care: 'full' }] };
const account = (id: string, over: Partial<Account> = {}): KnownHolding['account'] => ({ id, label: `Bank · ${id}`, type: 'investment', wrapperType: 'CTO', ...over });
const held = (value: number, over: Partial<KnownHolding> = {}): KnownHolding => ({ id: `line-${value}`, name: 'Something', value, account: account('cto'), ...over });
const known = (over: Partial<HouseholdFacts> = {}): EstateFile => {
    const facts: HouseholdFacts = { jurisdiction: 'FR', day: DAY, members, year: married, holdings: [], loans: [], payments: [], ...over };
    return knownEstate(getJurisdiction(facts.jurisdiction).estate, facts);
};

describe('the family', () => {
    it('comes from the household of the tax return', () => {
        expect(known()).toMatchObject({
            union: 'married', regime: 'community', main: { birthDate: '1950-05-14' }, partner: { name: 'Camille', birthDate: '1987-09-02' },
            people: [{ id: 'jules', name: 'Jules', relation: 'child', of: 'both', birthDate: '2013-03-21' }],
        });
        expect(known({ year: null, members: [] })).toMatchObject({ union: 'single', main: {}, people: [] });
        expect(known({ year: null })).not.toHaveProperty('partner');
    });

    it('says whose child it is, once the couple files two returns', () => {
        const child = (over: Partial<HouseholdYear>, dependant = {}): unknown => known({ year: { ...married, ...over, dependants: [{ memberId: 'jules', care: 'full', ...dependant }] } }).people[0];
        expect(child({ status: 'single', cohabiting: true })).toMatchObject({ of: 'main' });
        expect(child({ status: 'single', cohabiting: true }, { childOf: 'partner' })).toMatchObject({ of: 'partner' });
        expect(child({}, { childOf: 'self', disabled: true })).toMatchObject({ of: 'main', disabled: true });
        expect(child({}, { care: 'other_parent' })).toMatchObject({ livesElsewhere: true });
    });

    it('knows a life together, a death and what marriage changes nowhere else', () => {
        const together = known({ year: { ...married, status: 'single', cohabiting: true } });
        expect(together).toMatchObject({ union: 'cohabiting', partner: { name: 'Camille' } });
        expect(together).not.toHaveProperty('regime');
        const alone = known({ year: { ...married, status: 'widowed', deathDate: '2026-02-01', lastUnion: 'married' } });
        expect([alone.union, alone.partner]).toEqual(['widowed', undefined]);
        expect(known({ jurisdiction: 'UK', region: 'scotland' })).toMatchObject({ union: 'married', region: 'scotland' });
        expect(known({ jurisdiction: 'UK' })).not.toHaveProperty('regime');
    });
});

describe('what they own', () => {
    it('is a line for each account, each property and each object, the largest first', () => {
        const livret = account('livret', { type: 'savings', wrapperType: 'LIVRET' });
        const file = known({
            holdings: [
                held(1_000.4), held(500), held(300, { account: livret }),
                held(280_000, { id: 'flat', name: 'Flat', details: { kind: 'real_estate', nature: 'apartment', use: 'main_residence' } }),
                held(90_000, { id: 'studio', name: 'Studio', details: { kind: 'real_estate', nature: 'apartment', use: 'long_let' } }),
                held(7_000, { id: 'scpi', name: 'SCPI', details: { kind: 'real_estate', nature: 'scpi' } }),
                held(12_000, { id: 'car', name: 'Car', details: { kind: 'vehicle' } as KnownHolding['details'] }),
            ],
        });
        expect(file.assets.map(({ id, kind, label, value }) => [id, kind, label, value])).toEqual([
            ['flat', 'home', 'Flat', 280_000], ['studio', 'property', 'Studio', 90_000], ['car', 'other', 'Car', 12_000], ['scpi', 'investments', 'SCPI', 7_000],
            ['cto', 'investments', 'Bank · cto', 1_500.4], ['livret', 'savings', 'Bank · livret', 300],
        ]);
        const car = held(12_000, { id: 'car', details: { kind: 'vehicle' } as KnownHolding['details'] });
        expect(known({ jurisdiction: 'UK', holdings: [car] }).assets[0].kind).toBe('movables');
    });

    it('says what each account is for the tax: savings, coins, or a plan free of income tax in that country', () => {
        const kinds = (jurisdiction: 'FR' | 'UK'): unknown => Object.fromEntries(known({
            jurisdiction, holdings: [
                ...(['PEA', 'PEA_PME', 'ISA', 'LISA', 'GIA'] as const).map(wrapperType => held(100, { account: account(wrapperType, { wrapperType }) })),
                held(100, { account: account('coins', { type: 'crypto_spot', wrapperType: 'OTHER' }) }), held(100, { account: account('bank', { type: 'checking', wrapperType: 'OTHER' }) }),
            ],
        }).assets.map(({ id, kind }) => [id, kind]));
        expect(kinds('FR')).toEqual({ PEA: 'tax_free', PEA_PME: 'tax_free', ISA: 'investments', LISA: 'investments', GIA: 'investments', coins: 'crypto', bank: 'savings' });
        expect(kinds('UK')).toEqual({ PEA: 'investments', PEA_PME: 'investments', ISA: 'tax_free', LISA: 'tax_free', GIA: 'investments', coins: 'crypto', bank: 'savings' });
    });

    it('keeps what it has gained where that changes something, and never a loss', () => {
        const gains = (holdings: KnownHolding[], over: Partial<HouseholdFacts> = {}): unknown => known({ holdings, ...over }).assets.map(({ gain }) => gain);
        const pea = held(1_000, { gain: 400, account: account('pea', { wrapperType: 'PEA' }) });
        expect(gains([held(1_000, { gain: 400.456 }), held(500, { gain: -100 })])).toEqual([300.46]);
        expect(gains([held(1_000, { gain: -50 })])).toEqual([0]);
        expect(gains([held(1_000, { gain: 400, account: account('bank', { type: 'savings', wrapperType: 'LIVRET' }) })])).toEqual([undefined]);
        expect([gains([pea]), gains([{ ...pea, account: account('isa', { wrapperType: 'ISA' }) }], { jurisdiction: 'UK' })]).toEqual([[400], [undefined]]);
        const unlisted = { kind: 'private_equity' } as KnownHolding['details'];
        const flat: KnownHolding['details'] = { kind: 'real_estate', nature: 'apartment', use: 'long_let' };
        const things = [held(900, { id: 'firm', gain: 250, details: unlisted }), held(800, { id: 'flat', gain: 250, details: flat }), held(700, { id: 'home', gain: 250, details: { ...flat, use: 'main_residence' } })];
        expect(gains(things)).toEqual([250, undefined, undefined]);
        // Giving a property to let is selling it in the United Kingdom
        expect(gains(things, { jurisdiction: 'UK' })).toEqual([250, 250, undefined]);
        // Shared with someone who is no longer their partner: their half
        expect(gains([held(1_000, { gain: 400, account: account('joint', { holderId: JOINT_ID }) })], { year: { ...married, status: 'divorced' } })).toEqual([200]);
    });

    it('belongs to whoever holds the account', () => {
        const holders = (year: HouseholdYear, ...ids: Array<string | undefined>): unknown[] =>
            known({ year, holdings: ids.map((holderId, index) => held(100, { account: account(`a${index}`, { holderId }) })) }).assets.map(({ id, holder, value }) => [id, holder, value]);
        expect(holders(married, undefined, PARTNER_ID, JOINT_ID, 'jules')).toEqual([['a0', undefined, 100], ['a1', 'partner', 100], ['a2', 'both', 100]]);
        // Shared with someone who is no longer their partner: their half
        expect(holders({ ...married, status: 'divorced' }, PARTNER_ID, JOINT_ID)).toEqual([['a1', undefined, 50]]);
    });

    it('keeps apart what is paid to someone by name', () => {
        const av = account('av', { wrapperType: 'ASSURANCE_VIE', holderId: PARTNER_ID });
        const payments = [{ accountId: 'av', day: '2019-05-01', amount: 10_000 }, { accountId: 'av', day: '2021-05-14', amount: 5_000 }];
        const file = known({ members: [{ ...members[0], birthDate: '1951-05-14' }], holdings: [held(18_000, { account: av }), held(4_000, { account: account('per', { wrapperType: 'PER' }) })], payments });
        expect(file.contracts).toEqual([
            { id: 'av', kind: 'life_insurance', label: 'Bank · av', value: 18_000, holder: 'partner', contributions: 15_000, lateContributions: 5_000 },
            { id: 'per', kind: 'pension', label: 'Bank · per', value: 4_000 },
        ]);
        expect(file.assets).toEqual([]);
        // Life insurance of a French bank is an account like any other for the British tax
        expect(known({ jurisdiction: 'UK', holdings: [held(18_000, { account: av }), held(9, { account: account('sipp', { wrapperType: 'SIPP' }) })] })).toMatchObject({ assets: [{ id: 'av', kind: 'investments' }], contracts: [{ id: 'sipp', kind: 'pension' }] });
        const parts = held(7_000, { id: 'scpi', name: 'SCPI', details: { kind: 'real_estate', nature: 'scpi', scpi: { holding: 'life_insurance' } } });
        expect(known({ holdings: [parts] })).toMatchObject({ assets: [], contracts: [{ id: 'scpi', kind: 'life_insurance', value: 7_000 }] });
    });

    it('has its debts, with what each one paid for', () => {
        const flat = held(280_000, { id: 'flat', account: account('home', { holderId: JOINT_ID }), details: { kind: 'real_estate', nature: 'house', use: 'main_residence' } });
        const file = known({ holdings: [flat, held(-250)], loans: [{ id: 'loan', label: 'Home loan', amount: 120_000, instrumentId: 'flat', insured: true }, { id: 'car', label: 'Car loan', amount: 4_000, instrumentId: 'sold' }, { id: 'done', label: 'Repaid', amount: 0 }] });
        expect(file.debts).toEqual([
            { id: 'loan', label: 'Home loan', amount: 120_000, holder: 'both', assetId: 'flat', insured: true }, { id: 'car', label: 'Car loan', amount: 4_000 }, { id: 'cto', label: 'Bank · cto', amount: 250 },
        ]);
    });
});
