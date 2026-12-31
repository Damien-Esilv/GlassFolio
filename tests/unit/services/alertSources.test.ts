/** Alerts of the taxes, the loans, the cash flow…: each one brings its own code, once the data is on the screen (TGLA-445). */
import { describe, expect, it, vi } from 'vitest';
import type { Alert, NotificationCategory } from '../../../src/types';
import { ALERT_SOURCES, alertsFromSources, type AlertContext, type AlertSource } from '../../../src/services/alertSources';
import { installChunkReloadHandler } from '../../../src/services/storage/chunkReload';

const context: AlertContext = { baseCurrency: 'EUR', nowIso: '2026-05-10T09:00:00.000Z', sent: new Set() };
const everything = (): boolean => true;
const alert = (id: string): Alert => ({ id, type: 'info', title: id, message: id, date: context.nowIso, read: false });
const source = (id: string, category: NotificationCategory, more: Partial<AlertSource> = {}): AlertSource & { load: ReturnType<typeof vi.fn> } =>
    ({ id, category, load: vi.fn(async () => () => [alert(id)]), ...more } as AlertSource & { load: ReturnType<typeof vi.fn> });
const ids = (alerts: readonly Alert[]): string[] => alerts.map(({ id }) => id);

describe('sources of the alerts', () => {
    it('leaves on the server the code of a category that is off, or of what the user does not have', async () => {
        const [taxes, loans, rents] = [source('taxes', 'fiscal'), source('loans', 'portfolio'), source('rents', 'cashflow', { applies: () => false })];
        expect(ids(await alertsFromSources(context, category => category !== 'fiscal', [taxes, loans, rents]))).toEqual(['loans']);
        expect(taxes.load).not.toHaveBeenCalled();
        expect(rents.load).not.toHaveBeenCalled();
    });

    it('goes on without the one that cannot be downloaded or worked out, in the order of the list', async () => {
        const slow = source('slow', 'goals', { load: vi.fn(async () => async () => { await new Promise(resolve => setTimeout(resolve, 5)); return [alert('slow')]; }) });
        const gone = source('gone', 'fiscal', { load: vi.fn().mockRejectedValue(new Error('offline')) });
        const broken = source('broken', 'fiscal', { load: vi.fn(async () => () => { throw new Error('unreadable'); }) });
        expect(ids(await alertsFromSources(context, everything, [slow, gone, broken, source('last', 'cashflow')]))).toEqual(['slow', 'last']);
    });

    it('never reloads the tab for a download that the user did not ask for', async () => {
        installChunkReloadHandler();
        const failure = new Event('vite:preloadError', { cancelable: true });
        await alertsFromSources(context, everything, [source('old', 'fiscal', { load: async () => { window.dispatchEvent(failure); throw new Error('replaced by a new version'); } })]);
        expect(failure.defaultPrevented).toBe(false);
    });

    it('brings the taxes only to those who have a tax country', () => {
        const taxes = ALERT_SOURCES.filter(({ category }) => category === 'fiscal');
        const asked = (fiscalProfile: object | undefined): boolean[] => taxes.map(({ applies }) => applies?.({ ...context, preferences: { fiscalProfile } as never }) ?? true);
        expect(taxes.length).toBeGreaterThan(0);
        expect(new Set(asked(undefined))).toEqual(new Set([false]));
        expect(new Set(asked({}))).toEqual(new Set([false]));
        expect(new Set(asked({ jurisdiction: 'UK' }))).toEqual(new Set([true]));
        expect(new Set(asked({ taxResidenceCountries: ['FR'] }))).toEqual(new Set([true]));
    });

    it.each(ALERT_SOURCES.map(entry => [entry.id, entry] as const))('has an answer for %s', async (_id, { load }) => {
        const alerts = await (await load())({ ...context, preferences: { fiscalProfile: { jurisdiction: 'FR', subdivisionId: '75' } } as never });
        expect(Array.isArray(alerts)).toBe(true);
        for (const { dedupKey } of alerts) expect(dedupKey).toBeTruthy();
    });

    it('names each source once', () => {
        expect(new Set(ids(ALERT_SOURCES as unknown as Alert[])).size).toBe(ALERT_SOURCES.length);
    });
});
