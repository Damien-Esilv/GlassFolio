/** What has to be done after a death, and by when (Epic E60 — TGLA-435). */
import { describe, expect, it } from 'vitest';
import { viewOf, type EstateFile, type EstateTask } from '../../../../../src/services/tax/estate/estate';
import { getJurisdiction, type JurisdictionId } from '../../../../../src/services/tax/jurisdictions';
import { asset, child, DAY, estateFile } from './estateFiles';

function tasksOf(jurisdiction: JurisdictionId, over: Partial<EstateFile> = {}, day = DAY): readonly EstateTask[] {
    const { estate } = getJurisdiction(jurisdiction);
    const view = viewOf(estateFile({ jurisdiction, ...over }), 'main', day);
    return estate.tasks(view, estate.estimate(view));
}
const ids = (tasks: readonly EstateTask[]): string[] => tasks.map(({ id }) => id);
const dates = (tasks: readonly EstateTask[]): Record<string, string> => Object.fromEntries(tasks.flatMap(({ id, by }) => (by ? [[id, by]] : [])));
const partner = { birthDate: '1958-04-02' };

describe('after a death in France', () => {
    it('goes from the town hall to the last tax return, with the dates the law sets', () => {
        const tasks = tasksOf('FR');
        expect(ids(tasks)).toEqual(['frRegister', 'frTell', 'frFuneral', 'frHomeInsurer', 'frNotaire', 'frContracts', 'frSalarySavings', 'frDeclare', 'frAnswer', 'frIncome']);
        expect(dates(tasks)).toEqual({ frFuneral: '2026-06-29', frHomeInsurer: '2026-06-30', frSalarySavings: '2026-12-15', frDeclare: '2026-12-15' });
        // Six months after 31 August is the last day of February
        expect(dates(tasksOf('FR', {}, '2026-08-31')).frDeclare).toBe('2027-02-28');
        expect(tasks.every(({ officialUrl }) => officialUrl.startsWith('https://'))).toBe(true);
    });

    it('quotes the law of each step, and none when there is no single one', () => {
        const laws = Object.fromEntries(tasksOf('FR').map(({ id, legalRef }) => [id, legalRef]));
        expect(laws).toMatchObject({ frFuneral: 'CGCT, art. R. 2213-33', frHomeInsurer: 'Code des assurances, art. L. 121-10', frIncome: 'CGI, art. 175 et 204' });
        expect([laws.frTell, laws.frNotaire]).toEqual([undefined, undefined]);
    });

    it('offers a survivor’s pension after a marriage only', () => {
        expect(ids(tasksOf('FR', { union: 'married', partner }))).toContain('frPension');
        for (const union of ['civil_partnership', 'cohabiting'] as const) expect(ids(tasksOf('FR', { union, partner }))).not.toContain('frPension');
    });
});

describe('with some tax to pay in France', () => {
    const instalments = (assets: EstateFile['assets']): EstateTask | undefined => tasksOf('FR', { people: [child('a')], assets }).find(({ id }) => id === 'frInstalments');

    it('says what paying little by little comes to, longer when most of it is hard to sell', () => {
        // 78 194 € of duties: 3 payments over a year, or 7 over three years
        const cash = instalments([asset('cash', 501_500), asset('furniture', 0, { kind: 'movables' })]);
        expect(cash).toMatchObject({ params: { count: 3, each: 26_065, years: 1 }, legalRef: 'CGI, annexe 3, art. 396 à 404 B' });
        expect(instalments([asset('flat', 501_500, { kind: 'property' }), asset('furniture', 0, { kind: 'movables' })])).toMatchObject({ params: { count: 7, each: 11_171, years: 3 } });
        expect(instalments([asset('cash', 1_000)])).toBeUndefined();
    });
});

describe('with coins', () => {
    it.each(['FR', 'UK'] as const)('starts by finding them (%s)', country => {
        const coins = { people: [child('a')], assets: [asset('coins', 9_000, { kind: 'crypto' })] };
        expect(ids(tasksOf(country, coins))).toContain('coins');
        expect(ids(tasksOf(country))).not.toContain('coins');
        // Those of the partner are not in the estate
        expect(ids(tasksOf(country, { ...coins, union: 'cohabiting', partner, assets: [asset('coins', 9_000, { kind: 'crypto', holder: 'partner' })] }))).not.toContain('coins');
    });
});

describe('after a death in the United Kingdom', () => {
    const taxed = { people: [child('a')], assets: [asset('cash', 500_000)] };

    it('leaves time to claim a loss on what is sold, when there is some tax', () => {
        const owned = [asset('shares', 400_000, { kind: 'investments' }), asset('flat', 200_000, { kind: 'property' })];
        expect(dates(tasksOf('UK', { ...taxed, assets: owned }))).toMatchObject({ ukSharesLoss: '2027-06-15', ukLandLoss: '2029-06-15' });
        // An ISA can hold shares too
        expect(ids(tasksOf('UK', { ...taxed, assets: [asset('isa', 500_000, { kind: 'tax_free' })] }))).toContain('ukSharesLoss');
        // Nothing to win back when there is no tax
        expect(ids(tasksOf('UK', { ...taxed, assets: [asset('shares', 90_000, { kind: 'investments' })] }))).not.toContain('ukSharesLoss');
        expect(ids(tasksOf('UK', taxed))).toEqual(expect.not.arrayContaining(['ukSharesLoss', 'ukLandLoss']));
    });

    it('asks for the tax by the end of the sixth month, when there is some', () => {
        const tasks = tasksOf('UK', taxed);
        expect(ids(tasks)).toEqual(['ukRegister', 'ukTellOnce', 'ukFuneral', 'ukValue', 'ukPay', 'ukReport', 'ukProbate']);
        expect(dates(tasks)).toEqual({ ukPay: '2026-12-31', ukReport: '2027-06-15' });
        // The example of GOV.UK: a death in January, the tax by 31 July
        expect(dates(tasksOf('UK', taxed, '2027-01-10')).ukPay).toBe('2027-07-31');
        expect(ids(tasksOf('UK', { ...taxed, assets: [asset('cash', 90_000)] }))).not.toContain('ukPay');
    });

    it('counts the days to register in the nation of the person', () => {
        const days = (region?: string): unknown => tasksOf('UK', { region }).find(({ id }) => id === 'ukRegister')?.params?.days;
        expect(days()).toBe(5);
        expect(days('scotland')).toBe(8);
    });

    it('quotes the law of each step, and none when there is no single one', () => {
        const laws = Object.fromEntries(tasksOf('UK').map(({ id, legalRef }) => [id, legalRef]));
        expect(laws.ukRegister).toMatch(/1953, ss\. 16 and 17.*\(Scotland\) Act 1965, s\. 23/);
        expect([laws.ukTellOnce, laws.ukFuneral]).toEqual([undefined, undefined]);
    });

    it('thinks of the partner, and of the band that was not used', () => {
        const couple = tasksOf('UK', { ...taxed, union: 'married', partner });
        expect(ids(couple)).toEqual(expect.arrayContaining(['ukSupport', 'ukKeep']));
        expect(dates(couple).ukSupport).toBe('2026-09-15');
        // Help for the partner does not need a marriage; the band does
        const unmarried = ids(tasksOf('UK', { ...taxed, union: 'cohabiting', partner }));
        expect(unmarried).toContain('ukSupport');
        expect(unmarried).not.toContain('ukKeep');
        const widowed = tasksOf('UK', { ...taxed, union: 'widowed', unusedBands: { threshold: 1, home: 1 } });
        expect(dates(widowed).ukBand).toBe('2028-06-15');
        expect(ids(widowed)).not.toContain('ukKeep');
        expect(ids(tasksOf('UK', { ...taxed, union: 'widowed', unusedBands: { threshold: 0, home: 0 } }))).not.toContain('ukBand');
    });
});
