/** A change to a file as the assistant describes it (Epic E60 — TGLA-436). */
import { describe, expect, it } from 'vitest';
import type { EstateFile } from '../../../../../src/services/tax/estate/estate';
import { editEstate, type EstateEdits } from '../../../../../src/services/tax/estate/estateEdits';
import { asset, child, estateFile, person } from './estateFiles';

const known = estateFile({
    union: 'married', regime: 'community', partner: { name: 'Camille' },
    people: [child('z', { name: 'Zoé' }), child('l', { name: 'Léo' })],
    assets: [asset('flat', 200_000, { label: 'Appartement', kind: 'home' }), asset('cto', 1_000)],
    debts: [{ id: 'loan', label: 'Prêt', amount: 90_000 }],
});
const edit = (edits: EstateEdits, file: EstateFile = known, side: 'main' | 'partner' = 'main') => editEstate({ file, known }, side, edits);
const after = (edits: EstateEdits, file?: EstateFile, side?: 'main' | 'partner'): EstateFile => {
    const result = edit(edits, file, side);
    if (!result.success) throw new Error(`${result.error} ${result.at ?? ''}`);
    return result.file;
};

describe('a change to a file', () => {
    it('leaves alone what is not given', () => {
        expect(after({})).toEqual(known);
        const { assets, ...rest } = after({ assets: [{ id: 'flat', value: 250_000 }] });
        expect(assets).toEqual([{ ...known.assets[0], value: 250_000 }, known.assets[1]]);
        expect(rest).toEqual((({ assets: _assets, ...others }) => others)(known));
    });

    it('adds a line, takes one out, and brings back one that was left out', () => {
        const without = after({ assets: [{ id: 'flat', remove: true }, { label: 'Voiture', kind: 'other', value: 9_000 }] });
        expect(without.assets).toEqual([known.assets[1], { id: expect.stringMatching(/^e-/), label: 'Voiture', kind: 'other', value: 9_000 }]);
        expect(after({ assets: [{ id: 'flat', value: 210_000 }] }, without).assets.map(({ id, value }) => [id, value])).toEqual([['flat', 210_000], ['cto', 1_000], [without.assets[1].id, 9_000]]);
        expect(edit({ assets: [{ id: 'nope', value: 1 }] })).toEqual({ success: false, error: 'not_found', at: 'nope' });
        expect(edit({ assets: [{ remove: true }] })).toMatchObject({ success: false, error: 'not_found' });
    });

    it('takes a fact away with an empty text', () => {
        const dated = after({ day: '2026-02-01', main: { birthDate: '1950-01-01', disabled: true }, people: [{ id: 'z', birthDate: '1990-01-02', disabled: true }] });
        expect(dated).toMatchObject({ day: '2026-02-01', main: { birthDate: '1950-01-01', disabled: true }, people: [{ birthDate: '1990-01-02', disabled: true }, {}] });
        const cleared = after({ day: '', main: { disabled: false }, people: [{ id: 'z', birthDate: '', disabled: false }] }, dated);
        expect(cleared).not.toHaveProperty('day');
        expect(cleared.main).toEqual({ birthDate: '1950-01-01' });
        expect(cleared.people[0]).toEqual(known.people[0]);
    });

    it('names people and things by their id or by what they are called, even in the same call', () => {
        const file = after({
            people: [{ name: 'Tom', relation: 'grandchild', parentId: 'zoe' }, { name: 'Asso', relation: 'charity' }],
            debts: [{ label: 'Travaux', amount: 5_000, assetId: 'appartement' }],
            contracts: [{ kind: 'life_insurance', label: 'Vie', value: 10_000, beneficiaries: [{ personId: 'Camille', share: 0.5 }, { personId: 'l', share: 0.5 }] }],
            gifts: [{ personId: 'LÉO', date: '2020-01-01', amount: 7 }],
            legacies: [{ personId: 'Asso', share: 0.1 }],
        });
        const [, , tom, charity] = file.people;
        expect(tom).toEqual({ id: expect.any(String), name: 'Tom', relation: 'grandchild', parentId: 'z' });
        expect(file.debts[1]).toMatchObject({ label: 'Travaux', assetId: 'flat' });
        expect(file.contracts[0].beneficiaries).toEqual([{ personId: 'partner', share: 0.5 }, { personId: 'l', share: 0.5 }]);
        expect(file.gifts).toEqual([{ id: expect.any(String), personId: 'l', date: '2020-01-01', amount: 7 }]);
        expect(file.wishes.main?.legacies).toEqual([{ id: expect.any(String), personId: charity.id, share: 0.1 }]);
    });

    it('refuses someone, or something, it does not know rather than leaving them out', () => {
        const twins = after({ people: [{ name: 'Zoe', relation: 'child', of: 'both' }] });
        expect(edit({ gifts: [{ personId: 'Zoé', date: '2020-01-01', amount: 7 }] }, twins)).toEqual({ success: false, error: 'missing_person', at: 'Zoé' });
        expect(edit({ gifts: [{ personId: 'partner', date: '2020-01-01', amount: 7 }] })).toEqual({ success: false, error: 'missing_person', at: 'partner' });
        expect(edit({ gifts: [{ date: '2020-01-01', amount: 7 }] })).toMatchObject({ success: false, error: 'missing_person' });
        expect(edit({ legacies: [{ personId: 'Nobody', amount: 7 }] })).toEqual({ success: false, error: 'missing_person', at: 'Nobody' });
        expect(edit({ legacies: [{ personId: 'z', assetId: 'Château' }] })).toEqual({ success: false, error: 'missing_asset', at: 'Château' });
        expect(edit({ people: [{ name: 'Tom', relation: 'grandchild' }] })).toEqual({ success: false, error: 'missing_person', at: 'Tom' });
        // A niece is the child of a brother or a sister, not of a child
        expect(edit({ people: [{ name: 'Lou', relation: 'niece_nephew', parentId: 'z' }] })).toMatchObject({ success: false, error: 'missing_person' });
        expect(edit({ people: [{ relation: 'sibling' }] })).toMatchObject({ success: false, error: 'missing_name' });
    });

    it("asks whose child it is, in a couple's file only", () => {
        expect(edit({ people: [{ name: 'Tom', relation: 'child' }] })).toEqual({ success: false, error: 'missing_person', at: 'Tom' });
        expect(after({ people: [{ name: 'Tom', relation: 'child', of: 'partner' }] }).people[2]).toMatchObject({ name: 'Tom', of: 'partner' });
        expect(after({ union: 'divorced', people: [{ name: 'Tom', relation: 'child' }] }).people[2]).toEqual({ id: expect.any(String), name: 'Tom', relation: 'child' });
    });

    it('wants all of a contract given', () => {
        const contract = (...shares: number[]): EstateEdits => ({ contracts: [{ kind: 'life_insurance', label: 'Vie', value: 1, beneficiaries: shares.map((share, index) => ({ personId: ['z', 'l', 'partner'][index], share })) }] });
        expect(edit(contract(0.5, 0.4))).toEqual({ success: false, error: 'invalid_shares', at: 'Vie' });
        expect(edit(contract(0.3333, 0.3333, 0.3333)).success).toBe(true);
        // None named: the spouse, then the children
        expect(after({ contracts: [{ kind: 'life_insurance', value: 1, beneficiaries: [] }] }).contracts[0]).not.toHaveProperty('beneficiaries');
    });

    it('leaves one thing by legacy: another kind takes its place', () => {
        const file = after({ legacies: [{ personId: 'z', amount: 5_000 }] });
        const [{ id }] = file.wishes.main!.legacies!;
        expect(after({ legacies: [{ id, assetId: 'cto' }] }, file).wishes.main?.legacies).toEqual([{ id, personId: 'z', assetId: 'cto' }]);
        expect(edit({ legacies: [{ personId: 'z' }] })).toMatchObject({ success: false, error: 'invalid_amount' });
        expect(edit({ legacies: [{ personId: 'z', amount: 1, share: 0.1 }] })).toMatchObject({ success: false, error: 'invalid_choice' });
        expect(after({ legacies: [{ id, remove: true }] }, file).wishes).toEqual({});
    });

    it('is about the one who dies: their gifts, their will', () => {
        const file = after({ gifts: [{ personId: 'z', date: '2020-01-01', amount: 7 }], legacies: [{ personId: 'l', amount: 3 }], leftToPartner: 'quarter' }, known, 'partner');
        expect(file.gifts).toEqual([{ id: expect.any(String), from: 'partner', personId: 'z', date: '2020-01-01', amount: 7 }]);
        expect(file.wishes).toEqual({ partner: { partner: 'quarter', legacies: [{ id: expect.any(String), personId: 'l', amount: 3 }] } });
        // A gift of the other one stays theirs when it is corrected
        expect(after({ gifts: [{ id: file.gifts[0].id, amount: 9 }] }, file).gifts[0]).toMatchObject({ from: 'partner', amount: 9 });
    });

    it('leaves the partner what the law allows, and forgets what it says already', () => {
        const decided = after({ leftToPartner: 'everything' });
        expect(decided.wishes).toEqual({ main: { partner: 'everything' } });
        // A quarter is what the law gives here: nothing to write
        expect(after({ leftToPartner: 'quarter' }, decided).wishes).toEqual({});
        // The use of everything is worth nothing certain without the partner's age
        expect(edit({ leftToPartner: 'usufruct' })).toEqual({ success: false, error: 'invalid_choice', at: 'leftToPartner' });
        expect(after({ leftToPartner: 'quarter', partner: { birthDate: '1958-04-02' } }).wishes).toEqual({ main: { partner: 'quarter' } });
        expect(after({ gifts: [{ personId: 'z', date: '2020-01-01', amount: 7 }] }, decided).wishes).toEqual(decided.wishes);
    });

    it('knows a partner only in a couple', () => {
        const alone = estateFile();
        for (const edits of [{ partner: { name: 'Paul' } }, { leftToPartner: 'everything' }, { assets: [{ kind: 'home', value: 1, owner: 'both' }] }, { people: [{ name: 'Tom', relation: 'child', of: 'partner' }] }] satisfies EstateEdits[]) {
            expect(editEstate({ file: alone, known: alone }, 'main', edits)).toEqual({ success: false, error: 'invalid_choice', at: 'partner' });
        }
        expect(editEstate({ file: alone, known: alone }, 'main', { union: 'married', partner: { name: 'Paul' } })).toMatchObject({ success: true, file: { union: 'married', regime: 'community', partner: { name: 'Paul' } } });
        expect(edit({ union: 'civil_partnership', regime: 'universal' })).toEqual({ success: false, error: 'invalid_choice', at: 'regime' });
    });

    it('says whose something is only when the marriage would say otherwise', () => {
        const { assets } = after({ assets: [{ id: 'flat', owner: 'both' }, { id: 'cto', owner: 'partner' }] });
        expect(assets[0]).toEqual(known.assets[0]);
        expect(assets[1]).toMatchObject({ owner: 'partner' });
    });

    it('keeps the user in their place in the file of a relative', () => {
        const file = estateFile({ people: [person('mum', 'child'), person('me', 'grandchild', { name: '', parentId: 'mum' })] });
        const relative = (edits: EstateEdits) => editEstate({ file, known: estateFile(), self: 'me' }, 'main', edits);
        expect(relative({ people: [{ id: 'me', birthDate: '2000-01-01' }] })).toMatchObject({ success: true, file: { people: [{}, { name: '', birthDate: '2000-01-01', parentId: 'mum' }] } });
        for (const change of [{ remove: true }, { relation: 'friend' as const }]) expect(relative({ people: [{ id: 'me', ...change }] })).toEqual({ success: false, error: 'invalid_choice', at: 'me' });
    });

    it('completes the thresholds a late spouse did not use', () => {
        const widowed = estateFile({ jurisdiction: 'UK', union: 'widowed' });
        expect(editEstate({ file: widowed, known: widowed }, 'main', { unusedBands: { threshold: 1 } })).toMatchObject({ success: true, file: { unusedBands: { threshold: 1, home: 0 } } });
    });
});
