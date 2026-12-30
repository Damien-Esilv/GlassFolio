/**
 * The app and the State find the same figures, and the page gives the State's calculators what they ask for (Epic E60 —
 * TGLA-440). What service-public.gouv.fr and HMRC answered to invented cases is kept in the copies of the weekly robot, which
 * asks them again: when an answer changes, this test says that the app has to follow.
 */
import { describe, expect, it } from 'vitest';
import OFFICIAL from '../../../../fixtures/tax-registry/calculators.json';
import { estimateEstate, isUnited, PARTNER, viewOf, type EstateFile, type EstateRelation, type EstateUnion, type OfficialCheck } from '../../../../../src/services/tax/estate/estate';
import { getJurisdiction } from '../../../../../src/services/tax/jurisdictions';
import { registryRules } from '../../../../../src/services/tax/registry/loadRegistry';
import { rateAfter } from '../../../../../src/services/tax/registry/schema';
import { successionFields } from '../../../../../src/services/tax/registry/sources/simulators.mjs';
import { asset, child, estateFile, person, worth } from './estateFiles';

const DAY = OFFICIAL.succession.checkedAt;

const checkOf = (file: EstateFile): OfficialCheck => {
    const { estate } = getJurisdiction(file.jurisdiction);
    return estate.official(viewOf(file, 'main', DAY), estimateEstate(estate, file, 'main', DAY).first);
};

const UNIONS: Record<string, EstateUnion> = { spouse: 'married', civil_partner: 'civil_partnership' };
const fileFor = (heir: string, amount: number, disabled = false): EstateFile => {
    const union = UNIONS[heir] ?? 'single';
    return estateFile({
        union, assets: worth(amount),
        ...(isUnited(union)
            ? { partner: {}, wishes: { main: { partner: 'everything' } } }
            : { people: [person('a', heir as EstateRelation, { disabled })], wishes: { main: { legacies: [{ id: 'all', personId: 'a', share: 1 }] } } }),
    });
};

describe('the calculator of inheritance tax of service-public.gouv.fr', () => {
    it.each(OFFICIAL.succession.cases)('agrees for a $heir who receives $amount €', ({ heir, disabled = false, amount, answer }) => {
        const { heirs } = estimateEstate(getJurisdiction('FR').estate, fileFor(heir, amount, disabled), 'main', DAY).first;
        expect(heirs).toMatchObject([{ total: amount, tax: answer }]);
    });

    it.each(OFFICIAL.succession.cases.filter(({ answer }) => answer > 0))('opens filled in for a $heir who receives $amount €, and is expected to say $answer €', ({ heir, disabled = false, amount, answer }) => {
        expect(checkOf(fileFor(heir, amount, disabled))).toEqual({
            url: 'https://www.service-public.gouv.fr/simulateur/calcul/droits-succession',
            forms: [{ personId: 'a', amount, result: answer, fields: successionFields({ heir, disabled, amount, day: DAY }) }],
        });
    });

    it('is given what it asks for, and no name', () => {
        const common = { view: 'Particuliers-DSE', step: '1', script: '0', result: '', qualiteDefunt: 'Autre', domicileDefuntEnFrance: 'oui', dateOuvertureSuccession: DAY, mutileDeGuerre: 'non' };
        const fields = (heir: string, disabled = false): object => successionFields({ heir, disabled, amount: 150_000.5, day: DAY });
        expect(fields('child')).toEqual({ ...common, montantActifSuccessoral: '150000.50', situationHandicap: 'non', liensParenteDirect: 'sa fille ou son fils', renonciationParent: 'non' });
        expect(fields('sibling', true)).toEqual({
            ...common, montantActifSuccessoral: '150000.50', situationHandicap: 'oui', liensParenteDirect: 'autreMembreFamille', liensParenteSuite: 'sa soeur ou son frère', vieAvecDefunt5Ans: 'non', renonciationFrereSoeur: 'non',
        });
        expect(fields('relative')).toMatchObject({ liensParenteDirect: 'autreMembreFamille', liensParenteSuite: 'un autre membre de la famille', liensParenteFin: 'sa cousine ou son cousin germain' });
        expect(fields('friend')).toMatchObject({ liensParenteDirect: 'sans lien de parenté ' });
        expect(() => fields('neighbour')).toThrow('neighbour');
    });

    it('takes neither past gifts nor life insurance: what it should say leaves them out', () => {
        const file = estateFile({
            people: [child('a')], assets: worth(150_000), gifts: [{ id: 'g', personId: 'a', date: '2020-03-04', amount: 80_000 }],
            contracts: [{ id: 'av', kind: 'life_insurance', label: '', value: 400_000, beneficiaries: [{ personId: 'a', share: 1 }] }],
        });
        expect(checkOf(file).forms).toMatchObject([{ personId: 'a', amount: 150_000, result: 8_194 }]);
        expect(estimateEstate(getJurisdiction('FR').estate, file, 'main', DAY).first.heirs[0].tax).toBeGreaterThan(8_194);
    });

    it('is only offered for those it can work out: neither who pays nothing, nor who takes the place of someone', () => {
        const file = estateFile({
            union: 'married', partner: {}, assets: worth(900_000), wishes: { main: { partner: 'quarter' } },
            people: [child('a'), child('b', { deceased: true }), person('g', 'grandchild', { parentId: 'b' }), child('z', { of: 'partner' }), person('msf', 'charity')],
        });
        const legacies = [{ id: 'l1', personId: 'z', amount: 30_000 }, { id: 'l2', personId: 'msf', amount: 5_000 }];
        const check = checkOf({ ...file, wishes: { main: { partner: 'quarter', legacies } } });
        expect(check.forms?.map(({ personId }) => personId)).toEqual(['a', 'z']);
        // The child of the partner only has no family tie with the one who dies
        expect(check.forms?.[1].fields).toMatchObject({ liensParenteDirect: 'sans lien de parenté ' });
        expect(checkOf(estateFile({ people: [child('a')], assets: worth(50_000) }))).toEqual({ url: expect.stringContaining('droits-succession') });
        expect(checkOf(estateFile({ union: 'cohabiting', partner: {}, assets: worth(50_000), wishes: { main: { partner: 'everything' } } })).forms?.[0]).toMatchObject({ personId: PARTNER, result: 29_044 });
    });
});

describe('the calculator of a usufruct of service-public.gouv.fr', () => {
    it.each(OFFICIAL.usufruct.cases)('agrees at $age', ({ age, value, answer }) => {
        expect(Math.round(value * rateAfter(registryRules('FR', DAY.slice(0, 4)).params.usufruct.byAge, age))).toBe(answer);
    });
});

describe('the questions of HMRC about an estate', () => {
    type Case = Partial<Record<'property' | 'homeToFamily' | 'money' | 'belongings' | 'shares' | 'other' | 'mortgages' | 'debts' | 'gifts' | 'unused' | 'partner' | 'charity', number>> & { allToPartner?: boolean; answer: number };
    const ukFile = ({ property = 0, homeToFamily: home = 0, money = 0, belongings = 0, shares = 0, other = 0, mortgages = 0, debts = 0, gifts = 0, unused = 0, partner = 0, allToPartner = false, charity = 0 }: Case): EstateFile => estateFile({
        jurisdiction: 'UK', union: partner || allToPartner ? 'married' : unused ? 'widowed' : 'single', ...(partner || allToPartner ? { partner: {} } : {}), ...(unused ? { unusedBands: { threshold: unused / 325_000, home: 0 } } : {}),
        people: [child('a'), person('rspca', 'charity')],
        assets: [asset('home', home, { kind: 'home' }), asset('flat', property - home, { kind: 'property' }), asset('cash', money), asset('car', belongings, { kind: 'movables' }), asset('fund', shares, { kind: 'investments' }), asset('boat', other, { kind: 'other' })].filter(({ value }) => value > 0),
        debts: [{ id: 'loan', label: '', amount: mortgages, assetId: 'flat' }, { id: 'card', label: '', amount: debts }],
        // £3,000 of this tax year and of the one before are left out
        gifts: gifts ? [{ id: 'g', personId: 'a', date: '2025-05-01', amount: gifts + 6_000 }] : [],
        wishes: { main: allToPartner ? { partner: 'everything' } : { partner: 'nothing', legacies: [{ id: 'l1', personId: PARTNER, amount: partner }, { id: 'l2', personId: 'rspca', amount: charity }].filter(({ amount }) => amount > 0) } },
    });

    it.each(OFFICIAL.estateValue.cases as Case[])('have their answers, in the same order, and the same value of $answer £', given => {
        const { allToPartner, answer, ...answers } = given;
        // It asks « Did they…? » before some amounts; before what the partner receives: « Have they left everything to them? »
        const say: Record<string, 'yes' | 'no'> = { homeToFamily: 'yes', gifts: 'yes', unused: 'yes', partner: 'no' };
        expect(checkOf(ukFile(given))).toEqual({
            url: 'https://www.tax.service.gov.uk/guidance/check-inheritance-tax-due',
            answers: [
                { key: 'day', value: DAY }, ...Object.entries(answers).map(([key, amount]) => ({ key, ...(say[key] ? { say: say[key] } : {}), value: amount })),
                ...(allToPartner ? [{ key: 'allToPartner', say: 'yes' }] : []),
            ],
            result: answer,
        });
    });

    it('put what the app keeps apart where HMRC asks for it', () => {
        const file = estateFile({
            jurisdiction: 'UK', day: '2027-06-01', people: [child('a')], assets: [
                asset('home', 200_000, { kind: 'home' }), asset('farm', 90_000, { kind: 'farmland' }), asset('woods', 20_000, { kind: 'woodland' }),
                asset('firm', 40_000, { kind: 'business' }), asset('aim', 10_000, { kind: 'market_shares' }), asset('isa', 7_000, { kind: 'tax_free' }), asset('coins', 2_000, { kind: 'crypto' }), asset('boat', 5_000.4, { kind: 'other' }),
            ],
            debts: [{ id: 'loan', label: '', amount: 80_000, assetId: 'home' }, { id: 'boatLoan', label: '', amount: 3_000, assetId: 'boat' }], contracts: [{ id: 'sipp', kind: 'pension', label: '', value: 70_000, beneficiaries: [{ personId: 'a', share: 1 }] }],
        });
        const { estate } = getJurisdiction('UK');
        const { answers, result } = estate.official(viewOf(file, 'main', '2027-06-01'), estimateEstate(estate, file, 'main', '2027-06-01').first);
        // Without the loan on the home, as it asks; pensions count from April 2027
        expect(answers).toEqual([{ key: 'day', value: '2027-06-01' }, { key: 'property', value: 310_000 }, { key: 'homeToFamily', say: 'yes', value: 200_000 }, { key: 'shares', value: 57_000 }, { key: 'other', value: 77_000 }, { key: 'mortgages', value: 80_000 }, { key: 'debts', value: 3_000 }]);
        expect(result).toBe(361_000);
    });
});
