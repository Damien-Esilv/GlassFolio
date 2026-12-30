/** What to do by a date (TGLA-404): a wedding, a birth, a gift, a notice that arrived, the end of the tax year. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
const services = vi.hoisted(() => ({ load: vi.fn(), tips: vi.fn() }));
vi.mock('../../../../../src/services/tax/declaration/declarationService', async original => ({ ...(await original<object>()), declarationService: { load: services.load } }));
// Nothing is held but what a test adds to a file
vi.mock('../../../../../src/services/portfolioService', () => ({ portfolioService: { getPositions: () => Promise.resolve([]) } }));
vi.mock('../../../../../src/services/liabilities/liabilityService', () => ({ liabilityService: { list: () => Promise.resolve([]) } }));
vi.mock('../../../../../src/services/tax/taxOptimizationService', () => ({ taxOptimizationService: { currentTips: services.tips } }));

import i18n from '../../../../../src/i18n';
import '../../../../../src/services/tax/taxI18n';
import { alertText } from '../../../../../src/utils/alertText';
import frTax from '../../../../../locales/fr/tax.json';
import enTax from '../../../../../locales/en/tax.json';
import { householdService } from '../../../../../src/services/tax/household/householdService';
import type { EstateFile } from '../../../../../src/services/tax/estate/estate';
import { estateService } from '../../../../../src/services/tax/estate/estateService';
import { PARTNER_ID, type HouseholdMember, type HouseholdYear } from '../../../../../src/services/tax/household/household';
import type { JurisdictionId } from '../../../../../src/services/tax/jurisdictions';
import { REMINDER_KEYS } from '../../../../../src/services/tax/reminders/reminders';
import { alertService } from '../../../../../src/services/alertService';
import { taxReminderAlerts, taxReminderService } from '../../../../../src/services/tax/reminders/reminderService';
import { windfallService } from '../../../../../src/services/tax/windfall/windfallService';
import type { UserPreferences } from '../../../../../src/types/domain';
import type { FiscalProfile } from '../../../../../src/types/types.backend';
import { preparedDeclaration, salary } from '../../../helpers/declarationContext';

const profileOf = (jurisdiction: JurisdictionId): FiscalProfile => ({ jurisdiction, subdivisionId: jurisdiction === 'FR' ? '75' : 'england', byJurisdiction: {} }) as unknown as FiscalProfile;
const at = (day: string): void => { vi.useFakeTimers({ now: new Date(`${day}T10:00:00Z`), toFake: ['Date'] }); };
const live = (taxYear: string, year: Partial<HouseholdYear>, members: HouseholdMember[] = [], jurisdiction: JurisdictionId = 'FR') =>
    householdService.save(jurisdiction, taxYear, { members, year: { status: 'single', filing: 'own', birthDate: '1990-01-01', dependants: [], ...year } });
const keys = async (jurisdiction: JurisdictionId = 'FR'): Promise<string[]> => (await taxReminderService.list(profileOf(jurisdiction))).map(({ key }) => key);

beforeEach(() => {
    localStorage.clear();
    services.load.mockReset().mockResolvedValue({ ...preparedDeclaration(), declaration: { ...preparedDeclaration().declaration, complete: false } });
    services.tips.mockReset().mockResolvedValue({ taxYear: '2026', currency: 'EUR', levers: [] });
});
afterEach(() => { vi.useRealTimers(); });

describe('a change in the family, in France', () => {
    it('is to report within 60 days, even when the year has changed since', async () => {
        at('2027-01-10');
        await live('2026', { status: 'married', unionDate: '2026-12-05' });
        expect(await taxReminderService.list(profileOf('FR'))).toEqual([expect.objectContaining({ id: 'frUnion:2026-12-05', key: 'frUnion', by: '2027-02-03', late: false, params: { date: '2026-12-05' } })]);
    });

    it('covers a separation, a death and a birth', async () => {
        at('2026-06-20');
        await live('2026', { status: 'divorced', separationDate: '2026-05-20' });
        expect(await keys()).toEqual(['frSeparation']);
        await live('2026', { status: 'widowed', deathDate: '2026-05-20', lastUnion: 'married' });
        expect(await keys()).toEqual(['frDeath']);
        await live('2026', { dependants: [{ memberId: 'kid', care: 'full' }, { memberId: 'twin', care: 'full' }] }, [{ id: 'kid', relation: 'child', name: 'Lou', birthDate: '2026-06-01' }, { id: 'twin', relation: 'child', name: 'Max', birthDate: '2026-06-01' }]);
        expect(await keys()).toEqual(['frBirth']);
    });

    it('is still said when late, then forgotten, and never asked of someone on their parents return', async () => {
        await live('2026', { status: 'married', unionDate: '2026-03-01' });
        at('2026-05-10');
        expect(await taxReminderService.list(profileOf('FR'))).toEqual([expect.objectContaining({ by: '2026-04-30', late: true })]);
        at('2026-08-01');
        expect(await keys()).toEqual([]);
        at('2026-03-10');
        await live('2026', { status: 'married', unionDate: '2026-03-01', filing: 'attached' });
        expect(await keys()).toEqual([]);
    });
});

describe('done', () => {
    it('takes a reminder off the list for good', async () => {
        at('2026-06-10');
        await live('2026', { status: 'married', unionDate: '2026-06-01' });
        expect(await taxReminderService.complete(profileOf('FR'), 'frUnion:2026-06-01')).toBe(true);
        expect(await keys()).toEqual([]);
        expect(await taxReminderService.complete(profileOf('FR'), 'frUnion:2026-06-01')).toBe(false);
    });

    it('marks a gift as declared where it was entered', async () => {
        at('2026-06-10');
        const saved = await windfallService.save({ jurisdiction: 'FR', kind: 'cash_gift', date: '2026-06-01', amount: 5_000, tie: 'parent' });
        const id = saved.success ? saved.windfall.id : '';
        expect(await taxReminderService.list(profileOf('FR'))).toEqual([expect.objectContaining({ id: `windfall:${id}`, key: 'windfall', by: '2026-07-01' })]);
        await taxReminderService.complete(profileOf('FR'), `windfall:${id}`);
        expect(await keys()).toEqual([]);
        expect(windfallService.find('FR', id)?.declared).toBe(true);
    });
});

describe('the return', () => {
    it('says that the notice arrived, once the figures to compare are there', async () => {
        at('2026-08-05');
        expect(await keys()).toEqual([]);
        services.load.mockResolvedValue(preparedDeclaration({ income: [salary(30_000)] }));
        expect(await taxReminderService.list(profileOf('FR'))).toEqual([expect.objectContaining({ id: 'frNoticeArrived:2025', key: 'frNoticeArrived', page: '/tax/prepare?year=2025', params: { year: '2025' } })]);
        expect(services.load).toHaveBeenCalledWith('2025', expect.anything());
    });

    it('does not prepare a return outside these weeks', async () => {
        at('2026-02-10');
        await keys();
        expect(services.load).not.toHaveBeenCalled();
        expect(services.tips).not.toHaveBeenCalled();
    });

    it('gathers the advice that ends with the year', async () => {
        at('2026-11-20');
        const before = (id: string, date: string) => ({ id, status: 'applies', when: { kind: 'before', date } });
        services.tips.mockResolvedValue({ taxYear: '2026', currency: 'EUR', levers: [before('a', '2026-12-31'), before('b', '2026-12-31'), before('c', '2027-03-01')] });
        expect((await taxReminderService.list(profileOf('FR'))).find(({ key }) => key === 'yearTips')).toMatchObject({ id: 'yearTips:2026', by: '2026-12-31', params: { count: 2 }, page: '/tax/optimization?year=2026' });
    });
});

describe('in the United Kingdom', () => {
    it('asks for Child Benefit within three months, and to tell HMRC of a separation or a death', async () => {
        at('2026-06-20');
        await live('2026-27', { dependants: [{ memberId: 'kid', care: 'full' }] }, [{ id: 'kid', relation: 'child', name: 'Lou', birthDate: '2026-06-01' }], 'UK');
        expect(await taxReminderService.list(profileOf('UK'))).toEqual([expect.objectContaining({ key: 'ukBirth', by: '2026-09-01' })]);
        await live('2026-27', { status: 'divorced', separationDate: '2026-06-01' }, [], 'UK');
        const [separation] = await taxReminderService.list(profileOf('UK'));
        expect(separation).toMatchObject({ key: 'ukSeparation', late: false });
        expect(separation.by).toBeUndefined();
    });

    it('reminds of the registration when a return is due, and of the second payment on account', async () => {
        const due = preparedDeclaration({ jurisdiction: 'UK', income: [salary(30_000)] });
        const returnOf = (status: string, paymentsOnAccount: number) => ({ ...due, declaration: { ...due.declaration, duty: { ...due.declaration.duty, status }, tax: { ...due.declaration.tax, paymentsOnAccount } } });
        at('2026-09-20');
        services.load.mockResolvedValue(returnOf('ukNotRequired', 0));
        expect(await keys('UK')).toEqual([]);
        services.load.mockResolvedValue(returnOf('ukRequired', 0));
        expect(await taxReminderService.list(profileOf('UK'))).toEqual([expect.objectContaining({ id: 'ukRegister:2025-26', by: '2026-10-05' })]);
        at('2026-07-10');
        services.load.mockResolvedValue(returnOf('ukRequired', 900));
        expect(await taxReminderService.list(profileOf('UK'))).toEqual([expect.objectContaining({ id: 'ukSecondPayment:2024-25', by: '2026-07-31', amount: 900 })]);
    });
});

describe('an estate', () => {
    const place = (jurisdiction: JurisdictionId) => ({ jurisdiction, subdivisionId: profileOf(jurisdiction).subdivisionId });
    const CHILD: HouseholdMember = { id: 'kid', relation: 'child', name: 'Lou', birthDate: '1990-06-01' };
    /** What the household's file says besides what the app knows */
    const says = async (jurisdiction: JurisdictionId, change: Partial<EstateFile>): Promise<void> => {
        const [item] = await estateService.list(place(jurisdiction));
        expect(await estateService.save({ ...item, file: { ...item.file, ...change } })).toMatchObject({ success: true });
    };
    const money = (value: number): Pick<EstateFile, 'assets'> => ({ assets: [{ id: 'cash', kind: 'savings', label: 'Cash', value }] });
    const found = async (jurisdiction: JurisdictionId = 'FR') => taxReminderService.list(profileOf(jurisdiction));

    it('says what a birthday ends, in the year before it, when it would save some tax', async () => {
        at('2026-06-10');
        await live('2026', { birthDate: '1957-05-12', dependants: [{ memberId: 'kid', care: 'full' }] }, [CHILD]);
        expect(await found()).toEqual([]);
        await says('FR', money(600_000));
        // A fifth of what is insured, and of the furniture counted at 5 % of the estate
        expect(await found()).toEqual([{
            id: 'household:frInsuranceAge:main::2027-05-12', key: 'frInsuranceAge', params: { age: 70, amount: 152_500 }, by: '2027-05-11', late: false, ahead: true, saving: 32_025,
            page: '/tax/estate?step=savings&who=household:main', officialUrl: expect.stringMatching(/^https:/),
        }]);
        at('2026-05-10');
        expect(await keys()).toEqual([]);
        await live('2026', { birthDate: '1948-05-12', dependants: [{ memberId: 'kid', care: 'full' }] }, [CHILD]);
        at('2028-05-11');
        expect(await keys()).toEqual(['frFamilyCashAge']);
        at('2028-05-12');
        expect(await keys()).toEqual([]);
    });

    it('says what a birthday opens once it is there, for a while', async () => {
        await live('2026', { birthDate: '1958-05-12', dependants: [{ memberId: 'kid', care: 'full' }] }, [CHILD]);
        at('2028-05-12');
        await says('FR', money(600_000));
        const [late] = await found();
        expect(late).toMatchObject({ key: 'frInsuranceLate', params: { age: 70, amount: 30_500 }, saving: 6_405, since: '2028-05-12' });
        expect(late.by).toBeUndefined();
        at('2028-08-11');
        expect(await keys()).toEqual([]);
    });

    it('says when a measure that does not last starts, then its last weeks, never both at once', async () => {
        await live('2026', { birthDate: '1960-05-12', dependants: [{ memberId: 'kid', care: 'full' }] }, [CHILD]);
        await says('FR', money(600_000));
        const on = (day: string): Promise<string[]> => { at(day); return keys(); };
        expect(await on('2026-12-31')).toEqual([]);
        expect(await on('2027-01-01')).toEqual(['frFamilyCashRaised', 'frReducedGift']);
        expect(await on('2027-06-15')).toEqual([]);
        expect(await on('2027-11-01')).toEqual([]);
        expect(await on('2027-11-02')).toEqual(['frFamilyCashRaisedEnds', 'frReducedGiftEnds']);
        expect(await on('2027-12-31')).toEqual(['frFamilyCashRaisedEnds', 'frReducedGiftEnds']);
        expect(await on('2028-01-01')).toEqual([]);
    });

    it('speaks of the one who can still act, by name', async () => {
        at('2026-06-10');
        await live('2026', { status: 'married', birthDate: '1970-01-01', dependants: [{ memberId: 'kid', care: 'full' }] }, [{ id: PARTNER_ID, relation: 'partner', name: 'Camille', birthDate: '1957-05-12' }, CHILD]);
        await says('FR', { regime: 'separation', ...money(600_000) });
        // The money is the user's: nothing ends with the birthday of the partner
        expect(await found()).toEqual([]);
        await says('FR', { assets: [{ id: 'cash', kind: 'savings', label: 'Cash', value: 600_000, holder: 'partner' }] });
        expect(await found()).toEqual([expect.objectContaining({ id: 'household:frInsuranceAge:partner::2027-05-12', params: { age: 70, amount: 152_500, who: 'Camille' }, page: '/tax/estate?step=savings&who=household:partner' })]);
    });

    it('says when a gift is old enough to be made again, and what a new one brings', async () => {
        at('2026-06-10');
        await live('2026', { dependants: [{ memberId: 'kid', care: 'full' }] }, [CHILD]);
        const gift = (over: object) => ({ id: 'gift', personId: 'kid', date: '2011-06-01', amount: 50_000, ...over });
        const people = [{ id: 'kid', name: 'Lou', relation: 'child' as const }, { id: 'pal', name: 'Sam', relation: 'friend' as const }];
        await says('FR', { people, gifts: [gift({}), gift({ id: 'later', date: '2012-01-01' }), gift({ id: 'friend', personId: 'pal' })] });
        // No allowance between friends: nothing comes back
        expect(await found()).toEqual([expect.objectContaining({ id: 'household:frGiftRenewed:main:kid:2026-06-01', params: { date: '2011-06-01', years: 15, amount: 50_000, name: 'Lou' }, since: '2026-06-01' })]);
        expect((await found())[0]).not.toHaveProperty('saving');
        await says('FR', money(600_000));
        expect(await found()).toEqual([expect.objectContaining({ saving: 10_500, after: { count: 15, unit: 'years' }, tax: { before: 131_512, after: 116_512 } })]);
        // It was made: nothing to say any more
        await says('FR', { gifts: [gift({}), gift({ id: 'again', date: '2026-06-05', amount: 100_000 })] });
        expect(await found()).toEqual([]);
        await says('FR', { gifts: [gift({})] });
        at('2026-10-10');
        expect(await keys()).toEqual([]);
    });

    it('speaks of someone without a name all the same', async () => {
        at('2026-06-10');
        await live('2026', {});
        await says('FR', { people: [{ id: 'kid', name: '', relation: 'child' }], gifts: [{ id: 'gift', personId: 'kid', date: '2011-06-01', amount: 50_000 }] });
        expect((await found()).map(({ params }) => params.name)).toEqual(['@someone']);
    });

    it('covers a relative, and what they can give the user', async () => {
        at('2026-06-10');
        const added = await estateService.add(place('FR'), { name: 'Monique', tie: 'parent', birthDate: '1957-05-12' });
        if (!added.success) throw new Error(added.error);
        const { saved } = added;
        const file = { ...saved.file, ...money(600_000), gifts: [{ id: 'gift', personId: saved.self!, date: '2011-06-01', amount: 50_000 }] };
        await estateService.save({ ...saved, file });
        expect((await found()).map(({ key, params, page }) => ({ key, params, page }))).toEqual([
            { key: 'frInsuranceAge', params: { age: 70, amount: 152_500, who: 'Monique' }, page: `/tax/estate?step=savings&who=${saved.id}:main` },
            { key: 'frGiftRenewed', params: { date: '2011-06-01', years: 15, amount: 50_000, who: 'Monique', name: '@you' }, page: `/tax/estate?step=savings&who=${saved.id}:main` },
        ]);
        // Once the death has happened, nothing can be done any more
        await estateService.save({ ...saved, file: { ...file, day: '2026-06-01' } });
        expect(await found()).toEqual([]);
    });

    it('forgets a gift after seven years in the United Kingdom, unless it never counted', async () => {
        at('2026-06-20');
        await live('2026-27', { dependants: [{ memberId: 'kid', care: 'full' }] }, [CHILD], 'UK');
        await says('UK', { gifts: [{ id: 'gift', personId: 'kid', date: '2019-06-01', amount: 50_000 }, { id: 'small', personId: 'kid', date: '2019-05-20', amount: 2_000 }] });
        // 4,000 of the exemptions were left
        expect(await found('UK')).toEqual([expect.objectContaining({ key: 'giftForgotten', params: { date: '2019-06-01', years: 7, amount: 46_000, name: 'Lou' }, since: '2026-06-01' })]);
    });

    it('speaks of the yearly exemption in the last weeks only, and of a new rule a year ahead', async () => {
        at('2026-12-30');
        await live('2026-27', { dependants: [{ memberId: 'kid', care: 'full' }] }, [CHILD], 'UK');
        await says('UK', { ...money(600_000), contracts: [{ id: 'p', kind: 'pension', label: 'SIPP', value: 100_000 }] });
        const [pensions, ...others] = await found('UK');
        expect(pensions).toMatchObject({ key: 'ukPensionsCount', since: '2027-04-06', tax: { before: 110_000, after: 150_000 } });
        expect(pensions.by).toBeUndefined();
        expect(others).toEqual([]);
        at('2027-02-10');
        expect(await found('UK')).toEqual([expect.objectContaining({ key: 'ukYearEnd', by: '2027-04-05', params: { yearly: 3_000, amount: 3_000 }, saving: 1_200 }), expect.objectContaining({ key: 'ukPensionsCount' })]);
    });
});

describe('notifications', () => {
    it('come once, then again in the last week, and wait when the date is far', async () => {
        at('2026-06-10');
        await live('2026', { status: 'married', unionDate: '2026-06-01' });
        const [first] = await taxReminderAlerts(profileOf('FR'), new Set());
        expect(first).toMatchObject({ category: 'fiscal', type: 'info', titleKey: 'tax:reminders.items.frUnion.title', messageKey: 'tax:reminders.items.frUnion.notification', params: { date: '2026-06-01', deadline: '2026-07-31' }, actionUrl: '/tax' });
        at('2026-07-28');
        const [last] = await taxReminderAlerts(profileOf('FR'), new Set([first.dedupKey!]));
        expect(last.type).toBe('warning');
        expect(last.dedupKey).not.toBe(first.dedupKey);

        localStorage.clear();
        at('2026-06-10');
        await windfallService.save({ jurisdiction: 'FR', kind: 'inheritance', date: '2026-06-05', deathDate: '2026-06-01', amount: 150_000, tie: 'parent' });
        expect(await taxReminderAlerts(profileOf('FR'), new Set())).toEqual([]);
        expect(await keys()).toEqual(['windfall']);
    });

    it('reach the notifications with the other alerts, once', async () => {
        at('2026-06-10');
        await live('2026', { status: 'married', unionDate: '2026-06-01' });
        const check = async () => (await alertService.evaluateSmartAlerts({ positions: [], totalPortfolioValue: 0, preferences: { notifications: true, fiscalProfile: profileOf('FR') } as unknown as UserPreferences })).newAlerts.map(({ titleKey }) => titleKey);
        expect(await check()).toContain('tax:reminders.items.frUnion.title');
        expect(await check()).not.toContain('tax:reminders.items.frUnion.title');
    });

    it('do not prepare the return again once they were sent', async () => {
        at('2026-08-05');
        await taxReminderAlerts(profileOf('FR'), new Set(['tax-reminder-frNoticeArrived:2025']));
        expect(services.load).not.toHaveBeenCalled();
    });

    it('say nothing without a tax country', async () => {
        expect(await taxReminderAlerts(undefined, new Set())).toEqual([]);
    });

    it('give the figures of an estate, as soon as its date is on the list, in the language of the day', async () => {
        at('2026-06-10');
        const added = await estateService.add({ jurisdiction: 'FR' }, { name: 'Monique', tie: 'parent', birthDate: '1957-05-12' });
        if (!added.success) throw new Error(added.error);
        const { saved } = added;
        await estateService.save({ ...saved, file: { ...saved.file, assets: [{ id: 'cash', kind: 'savings', label: 'Cash', value: 600_000 }], gifts: [{ id: 'gift', personId: saved.self!, date: '2011-06-01', amount: 50_000 }] } });
        const alerts = await taxReminderAlerts(profileOf('FR'), new Set());
        const said = (language: string) => alerts.map(alert => alertText(alert, i18n.getFixedT(language))).map(({ title, message }) => `${title} | ${message}`.replace(/[\u00a0\u202f]/g, ' '));
        await i18n.changeLanguage('fr');
        expect(said('fr')).toEqual([
            "Assurance vie : verser avant 70 ans (Monique) | Avant 70 ans, 152 500 € versés sur une assurance vie paieraient moins d'impôt, ou aucun. Économie possible : 32 025 €.",
            'Don sans impôt pour vous : de nouveau possible (Monique) | Le don du 1er juin 2011 est oublié : 50 000 € peuvent être donnés à nouveau sans impôt. Économie possible : 10 500 €.',
        ]);
        await i18n.changeLanguage('en');
        expect(said('en')[1]).toBe('Tax-free gift for you: possible again (Monique) | The gift of June 1, 2011 is forgotten: €50,000 can be given again without tax. Possible saving: €10,500.');
        // Sent once, whatever its last week brings
        expect(await taxReminderAlerts(profileOf('FR'), new Set(alerts.map(({ dedupKey }) => dedupKey!)))).toEqual([]);
    });
});

it('has its texts in both languages', () => {
    for (const texts of [frTax, enTax]) {
        const items = (texts as unknown as { reminders: { items: Record<string, Record<string, string>> } }).reminders.items;
        for (const key of REMINDER_KEYS) expect(items[key]?.title && (items[key].body ?? items[key].body_other) && (items[key].notification ?? items[key].notification_other), key).toBeTruthy();
    }
});
