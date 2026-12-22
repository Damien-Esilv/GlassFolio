/** App icon (TGLA-369): the tab icon and the desktop app's Dock or taskbar icon follow the logo colour. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAppIconSvg, createAppIconSync } from '../../../../src/services/preferences/appIcon';

const root = document.documentElement;
const png = 'data:image/png;base64,AAAA';
/** What the CSS does when the logo setting changes. */
const follow = (on: boolean): void => {
    root.toggleAttribute('data-logo', on);
    if (on) root.setAttribute('data-logo', 'theme');
    root.style.setProperty('--color-brand-static', on ? '#710014' : '#137fec');
};
const icons = (): (string | null)[] => [...document.head.querySelectorAll('link')].map(link => link.getAttribute('href'));

describe('app icon (TGLA-369)', () => {
    const rasterize = vi.fn(async (_svg: string, _size: number) => png);
    const setAppIcon = vi.fn(async () => true);

    beforeEach(() => {
        document.head.innerHTML = '<link rel="icon" href="/favicon.ico"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="apple-touch-icon" href="/logo120.png">';
        follow(false);
        root.style.setProperty('--text-logo-mark', '#ffffff');
        rasterize.mockClear();
        setAppIcon.mockClear();
        window.glassfolioDesktop = undefined;
    });
    afterEach(() => {
        root.removeAttribute('style');
        root.removeAttribute('data-logo');
        window.glassfolioDesktop = undefined;
    });

    it('leaves the icons alone while the logo is blue', async () => {
        await createAppIconSync(rasterize)();
        expect(rasterize).not.toHaveBeenCalled();
        expect(icons()).toEqual(['/favicon.ico', '/favicon.svg', '/logo120.png']);
    });

    it('recolours every icon link, then puts the original files back', async () => {
        const sync = createAppIconSync(rasterize);
        follow(true);
        await sync();
        expect(icons()).toEqual([png, png, png]);
        follow(false);
        await sync();
        expect(icons()).toEqual(['/favicon.ico', '/favicon.svg', '/logo120.png']);
        expect(document.head.querySelectorAll('link')[1].getAttribute('type')).toBe('image/svg+xml');
        expect(document.head.querySelectorAll('link')[0].hasAttribute('type')).toBe(false);
    });

    it('sends the icon to the desktop app, and the blue one when the logo is blue again', async () => {
        window.glassfolioDesktop = { getInfo: async () => ({ platform: 'mac' }), setAppIcon } as never;
        const sync = createAppIconSync(rasterize);
        follow(true);
        await sync();
        expect(setAppIcon).toHaveBeenCalledTimes(1);
        follow(false);
        await sync();
        expect(setAppIcon).toHaveBeenCalledTimes(2);
    });

    it('reads the short hex colours the CSS build writes (#fff)', async () => {
        const sync = createAppIconSync(rasterize);
        root.style.setProperty('--text-logo-mark', '#fff');
        follow(true);
        await sync();
        expect(icons()[0]).toBe(png);
        expect(rasterize.mock.calls[0]).toEqual([expect.stringContaining('fill="#ffffff"'), 96]);
        follow(false);
        await sync();
        expect(icons()[0]).toBe('/favicon.ico');
    });

    it('works with an older desktop shell that cannot change its icon', async () => {
        window.glassfolioDesktop = { getInfo: async () => ({ platform: 'mac' }) } as never;
        follow(true);
        await expect(createAppIconSync(rasterize)()).resolves.toBeUndefined();
        expect(icons()[0]).toBe(png);
    });

    it('draws only hex colours', () => {
        expect(buildAppIconSvg({ color: '#c8f366', mark: '#06291f' })).toContain('fill="#c8f366"');
        expect(() => buildAppIconSvg({ color: '"/><script>', mark: '#ffffff' })).toThrow();
    });
});
