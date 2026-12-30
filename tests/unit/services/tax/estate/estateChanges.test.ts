/** What is saved of a file: only what differs from what the app knows by itself (Epic E60 — TGLA-432). */
import { describe, expect, it } from 'vitest';
import type { EstateAssetKind, EstateFile } from '../../../../../src/services/tax/estate/estate';
import { applyChanges, changesOf, consistentEstate, hasChanges, isCorrected, putBack, withLine } from '../../../../../src/services/tax/estate/estateChanges';
import { asset, child, estateFile, person } from './estateFiles';

const known = estateFile({ union: 'married', regime: 'community', partner: { name: 'Camille' }, people: [child('jules')], assets: [asset('cto', 1_000), asset('flat', 200_000, { kind: 'home', holder: 'both' })], debts: [{ id: 'loan', label: 'Loan', amount: 90_000 }] });
/** Saved, then read again */
const kept = (file: EstateFile): EstateFile => applyChanges(known, JSON.parse(JSON.stringify(changesOf(known, file))));

describe('changes', () => {
    it('are nothing while the user agrees', () => {
        expect(changesOf(known, known)).toEqual({ facts: {}, lines: {}, added: {} });
        expect(kept(known)).toEqual(known);
    });

    it('bring back what was typed, corrected, left out or emptied', () => {
        const { partner: _partner, regime: _regime, ...alone } = known;
        const file: EstateFile = {
            ...alone, union: 'divorced', main: {},
            people: [{ ...child('jules'), disabled: true }, person('mum', 'parent')],
            assets: [{ id: 'flat', kind: 'home', label: 'flat', value: 210_000 }, asset('cash', 500)],
            gifts: [{ id: 'g', personId: 'jules', date: '2024-01-01', amount: 5 }], wishes: { main: { legacies: [{ id: 'l', personId: 'mum', share: 0.1 }] } },
        };
        expect(kept(file)).toEqual(file);
    });

    it('leave the rest live', () => {
        const later: EstateFile = { ...known, assets: [asset('cto', 3_000), asset('flat', 250_000, { kind: 'home', holder: 'both' }), asset('new', 7)] };
        const corrected = changesOf(known, { ...known, assets: [{ ...known.assets[0], owner: 'main' }, { ...known.assets[1], value: 230_000 }] });
        expect(applyChanges(later, corrected).assets).toEqual([asset('cto', 3_000, { owner: 'main' }), asset('flat', 230_000, { kind: 'home', holder: 'both' }), asset('new', 7)]);
        // The account was closed: what was said of it does no harm
        expect(applyChanges({ ...known, assets: [] }, corrected).assets).toEqual([]);
    });
});

describe('the lines of a list', () => {
    it('say which ones were corrected', () => {
        expect(isCorrected(known.assets, known.assets[0])).toBe(false);
        // The order of the fields says nothing
        expect(isCorrected(known.assets, { value: 1_000, label: 'cto', kind: 'savings', id: 'cto' })).toBe(false);
        expect(isCorrected(known.assets, { ...known.assets[0], value: 2 })).toBe(true);
        expect(isCorrected(known.assets, { ...known.assets[0], owner: 'main' })).toBe(true);
        // Typed by the user: there is nothing to correct
        expect(isCorrected(known.assets, asset('typed', 5))).toBe(false);
    });

    it('take a line in the place of the former one, or at the end', () => {
        expect(withLine(known.assets, asset('cto', 5))).toEqual([asset('cto', 5), known.assets[1]]);
        expect(withLine(known.assets, asset('typed', 5)).map(({ id }) => id)).toEqual(['cto', 'flat', 'typed']);
    });

    it('take back a line that was left out, where it was and as the app knows it', () => {
        const typed = asset('typed', 5);
        expect(putBack(known.assets, [{ ...known.assets[1], value: 7 }, typed], 'cto')).toEqual([known.assets[0], { ...known.assets[1], value: 7 }, typed]);
    });

    it('tell a file nobody touched', () => {
        expect(hasChanges(known, known)).toBe(false);
        expect(hasChanges(known, { ...known, day: '2030-01-01' })).toBe(true);
        expect(hasChanges(known, { ...known, assets: [known.assets[0]] })).toBe(true);
        expect(hasChanges(known, { ...known, people: [...known.people, person('mum', 'parent')] })).toBe(true);
    });
});

describe('a file that holds together', () => {
    it('loses what pointed to someone or something that left', () => {
        const file = consistentEstate(estateFile({
            people: [child('a', { parentId: 'gone' })], assets: [asset('cash', 10)], debts: [{ id: 'd', label: '', amount: 5, assetId: 'gone' }],
            contracts: [{ id: 'c', kind: 'life_insurance', label: '', value: 9, beneficiaries: [{ personId: 'a', share: 1 }, { personId: 'gone', share: 1 }] }],
            gifts: [{ id: 'g', personId: 'gone', date: '2024-01-01', amount: 5 }, { id: 'h', personId: 'a', date: '2024-01-01', amount: 5 }],
            wishes: { main: { partner: 'everything', legacies: [{ id: 'l', personId: 'gone', amount: 1 }, { id: 'm', personId: 'a', assetId: 'gone' }, { id: 'n', personId: 'partner', amount: 1 }, { id: 'o', personId: 'a', assetId: 'cash' }] }, partner: { partner: 'nothing' } },
        }));
        expect(file.people[0]).not.toHaveProperty('parentId');
        expect(file.debts[0]).not.toHaveProperty('assetId');
        expect(file.contracts[0].beneficiaries).toEqual([{ personId: 'a', share: 1 }]);
        expect(file.gifts.map(({ id }) => id)).toEqual(['h']);
        expect(file.wishes).toEqual({ main: { legacies: [{ id: 'o', personId: 'a', assetId: 'cash' }] } });
    });

    it('keeps of a thing only what is asked for its kind: a flat has no signed commitment, a firm no latent gain', () => {
        const kept = (kind: EstateAssetKind, gain = 4): unknown => consistentEstate(estateFile({ assets: [asset('a', 10, { kind, gain, committed: true })] }), { assetQuestions: { investments: 'gain', business: 'committed' } }).assets[0];
        expect(kept('investments')).toEqual({ id: 'a', kind: 'investments', label: 'a', value: 10, gain: 4 });
        expect(kept('investments', 0)).toEqual({ id: 'a', kind: 'investments', label: 'a', value: 10, gain: 0 });
        expect(kept('business')).toEqual({ id: 'a', kind: 'business', label: 'a', value: 10, committed: true });
        expect(kept('property')).toEqual({ id: 'a', kind: 'property', label: 'a', value: 10 });
    });

    it('has a partner when the union needs one, and never otherwise', () => {
        expect(consistentEstate(estateFile({ union: 'cohabiting' })).partner).toEqual({});
        // Married without a word on it: the regime the law gives
        expect(consistentEstate(estateFile({ union: 'married' }), { regimes: ['community', 'separation'] }).regime).toBe('community');
        expect(consistentEstate(estateFile({ union: 'married', regime: 'separation' }), { regimes: ['community', 'separation'] }).regime).toBe('separation');
        const alone = consistentEstate({ ...known, union: 'widowed' }, { regimes: ['community'] });
        expect(alone).not.toHaveProperty('partner');
        expect(alone).not.toHaveProperty('regime');
        // What was typed stays: the user may only be looking
        expect([alone.assets, alone.people]).toEqual([known.assets, known.people]);
    });
});
