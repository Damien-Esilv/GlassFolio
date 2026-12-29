/**
 * App icon (TGLA-369): the browser tab icon, and the Dock or taskbar icon of the desktop app, follow the logo.
 *
 * The logo colour comes from the CSS (--color-brand-static, --text-logo-mark), so there is one rule for all of them:
 * blue unless the person chose "logo in the theme colour". The desktop shell keeps its icon only while it runs: the
 * icon of a closed app belongs to its signed bundle.
 */
import { setDesktopAppIcon, loadDesktopInfo, type DesktopPlatform } from '../desktop/desktopService';

const HEX = /^#[0-9a-f]{6}$/i;
/** The CSS build shortens a colour to three digits when it can: back to six. */
const readColor = (styles: CSSStyleDeclaration, name: string): string =>
    styles.getPropertyValue(name).trim().toLowerCase().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/, '#$1$1$2$2$3$3');

const ICON_LINKS = 'link[rel="icon"], link[rel="apple-touch-icon"]';
const HEXAGON = 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z';

export interface AppIconOptions {
    color: string;
    /** Colour of the hexagon. */
    mark: string;
    /** White rounded tile behind the logo; `inset` leaves the margin macOS expects around a Dock icon. */
    tile?: 'full' | 'inset';
}

/** The logo as an SVG, same drawing as public/favicon.svg (bare) and public/logo.svg (tile). */
export function buildAppIconSvg({ color, mark, tile }: AppIconOptions): string {
    if (!HEX.test(color) || !HEX.test(mark)) throw new Error('Icon colours must be #rrggbb');
    const logo = `<rect x="-34" y="-34" width="68" height="68" rx="18" fill="${color}" transform="rotate(45)"/>`
        + `<path transform="translate(-21 -21) scale(1.75)" d="${HEXAGON}" fill="${mark}" stroke="${mark}" stroke-width="1.2" stroke-linejoin="round"/>`;
    const side = tile === 'inset' ? 96 : 120;
    const background = tile ? `<rect x="${-side / 2}" y="${-side / 2}" width="${side}" height="${side}" rx="${side * 0.22}" fill="white"/>` : '';
    const scale = tile ? side / 120 : 1.2;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="-60 -60 120 120">${background}<g transform="scale(${scale})">${logo}</g></svg>`;
}

export type Rasterizer = (svg: string, size: number) => Promise<string | null>;

/** SVG to PNG data URL: Safari and Electron do not take SVG icons. */
const rasterizeSvg: Rasterizer = async (svg, size) => {
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, size, size);
    return canvas.toDataURL('image/png');
};

interface OriginalIcon {
    href: string | null;
    type: string | null;
}

const setOrRemove = (link: Element, name: string, value: string | null): void => {
    if (value === null) link.removeAttribute(name);
    else link.setAttribute(name, value);
};

/** One sync function, with the state it needs to put the original icons back. */
export function createAppIconSync(rasterize: Rasterizer = rasterizeSvg): () => Promise<void> {
    const originals = new Map<Element, OriginalIcon>();
    /** What the icons show; empty for the blue files shipped with the app. */
    let shown = '';
    let latest = 0;

    const sendToDesktop = async (color: string, mark: string, isLatest: () => boolean): Promise<void> => {
        const platform: DesktopPlatform | undefined = (await loadDesktopInfo())?.platform;
        if (!platform) return;
        const icon = await rasterize(buildAppIconSvg({ color, mark, tile: platform === 'mac' ? 'inset' : 'full' }), 512);
        if (icon && isLatest()) await setDesktopAppIcon(icon);
    };

    return async (): Promise<void> => {
        const followsTheme = document.documentElement.getAttribute('data-logo') === 'theme';
        const styles = getComputedStyle(document.documentElement);
        const color = readColor(styles, '--color-brand-static');
        const mark = readColor(styles, '--text-logo-mark');
        const wanted = followsTheme ? `${color} ${mark}` : '';
        if (!HEX.test(color) || !HEX.test(mark) || wanted === shown) return;
        shown = wanted;
        latest += 1;
        const run = latest;
        const isLatest = (): boolean => run === latest;

        if (!followsTheme) {
            originals.forEach((original, link) => {
                setOrRemove(link, 'href', original.href);
                setOrRemove(link, 'type', original.type);
            });
        } else {
            const [bare, tiled] = await Promise.all([
                rasterize(buildAppIconSvg({ color, mark }), 96),
                rasterize(buildAppIconSvg({ color, mark, tile: 'full' }), 180),
            ]);
            if (!isLatest() || !bare || !tiled) return;
            document.querySelectorAll(ICON_LINKS).forEach(link => {
                if (!originals.has(link)) originals.set(link, { href: link.getAttribute('href'), type: link.getAttribute('type') });
                link.setAttribute('href', link.getAttribute('rel') === 'apple-touch-icon' ? tiled : bare);
                link.setAttribute('type', 'image/png');
            });
        }
        await sendToDesktop(color, mark, isLatest);
    };
}

/** Keeps the icons in step with the theme and the logo choice, both written as attributes on <html>. */
export function startAppIconSync(): void {
    const sync = createAppIconSync();
    // An icon that cannot be drawn is no reason to disturb the app: the previous one stays
    const run = (): void => void sync().catch(() => undefined);
    new MutationObserver(run).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-logo'] });
    run();
}
