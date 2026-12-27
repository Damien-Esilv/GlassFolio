/** What to do by a date (TGLA-404): a wedding, a birth, a gift, a notice that arrived, the end of the tax year. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));
const services = vi.hoisted(() => ({ load: vi.fn(), tips: vi.fn() }));
vi.mock('../../../../../src/services/tax/declaration/declarationService', async original => ({ ...(await original<object>()), declarationService: { load: services.load } }));
vi.mock('../../../../../src/services/tax/taxOptimizationService', () => ({ taxOptimizationService: { currentTips: services.tips } }));

import frTax from '../../../../../locales/fr/tax.json';
import enTax from '../../../../../locales/en/tax.json';
import { householdService } from '../../../../../src/services/tax/household/householdService';
import type { HouseholdMember, HouseholdYear } from '../../../../../src/services/tax/household/household';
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
});

it('has its texts in both languages', () => {
    for (const texts of [frTax, enTax]) {
        const items = (texts as unknown as { reminders: { items: Record<string, Record<string, string>> } }).reminders.items;
        for (const key of REMINDER_KEYS) expect(items[key]?.title && (items[key].body ?? items[key].body_other) && (items[key].notification ?? items[key].notification_other), key).toBeTruthy();
    }
});
