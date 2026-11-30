#!/usr/bin/env node
/**
 * Captures the product screenshots used by the README and the showcase (public/screenshots/).
 *
 * Zero dependencies: drives a local Chrome/Chromium in headless mode over the DevTools protocol
 * with Node's built-in WebSocket. Start a production build on the demo account first, either
 * `GLASSFOLIO_DEMO=1 npm run docker:up` (port 3780) or `npm run build:local` then
 * `GLASSFOLIO_DEMO=1 npx vite preview --port 3781`, with no other tab open on it. The dev server
 * (`npm run dev:demo`) is not suitable: there the demo opens with a "could not be decrypted"
 * banner (React StrictMode runs the demo sign-in twice). Then:
 *
 *   npm run screenshots -- --base http://localhost:3781            (English: public/screenshots/en/)
 *   npm run screenshots -- --base http://localhost:3781 --lang fr  (French: public/screenshots/fr/)
 *   CHROME_PATH=/usr/bin/chromium npm run screenshots -- --base http://localhost:3780
 *
 * It signs in with the demo account (`/?demo=1`), so no personal data ends up in the images.
 * The English run also writes the README hero, the Open Graph card and the GitHub social preview.
 */
/* global WebSocket -- built into Node 22+ */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SCREENSHOT_LANGUAGES, SCREENSHOT_SHOTS } from './lib/screenshots.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, index, all) => {
    if (arg.startsWith('--')) pairs.push([arg.slice(2), all[index + 1]]);
    return pairs;
  }, [])
);

const DEFAULT_PORT = process.env.GLASSFOLIO_PORT || '3780';
const BASE_URL = args.base ?? `http://localhost:${DEFAULT_PORT}`;
const LANG = args.lang ?? 'en';
if (!SCREENSHOT_LANGUAGES.includes(LANG)) {
  console.error(`--lang must be one of: ${SCREENSHOT_LANGUAGES.join(', ')}`);
  process.exit(1);
}
/** Localized screenshots live in public/screenshots/<lang>/ (en, fr). */
const OUT_DIR = path.resolve(args.out ?? `public/screenshots/${LANG}`);
const README_HERO = path.resolve('public/screenshots/readme-hero.webp');
const OG_COVER = path.resolve('public/screenshots/og-cover.png');
/** GitHub social preview (1280×640), uploaded by hand in the repository settings; the site never serves it. */
const SOCIAL_PREVIEW = path.resolve('public/screenshots/Presentation.png');
const README_MOCKUP = path.resolve('scripts/readme-mockup.html');
const THEME = args.theme ?? 'night';
const DEBUG_PORT = 9333;
const VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 1.5 };
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findChrome() {
  const { access } = await import('node:fs/promises');
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try the next one
    }
  }
  throw new Error('Chrome not found. Set CHROME_PATH to a Chrome or Chromium executable.');
}

async function waitForDebugger() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Chrome is still starting
    }
    await sleep(200);
  }
  throw new Error('Chrome did not expose a debuggable page.');
}

function connect(wsUrl) {
  const socket = new WebSocket(wsUrl);
  const pending = new Map();
  let nextId = 1;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const handlers = pending.get(message.id);
    if (!handlers) return;
    pending.delete(message.id);
    if (message.error) handlers.reject(new Error(`${message.error.message} (${message.error.code})`));
    else handlers.resolve(message.result);
  });
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return { ready, send, close: () => socket.close() };
}

async function evaluate(cdp, expression) {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.text);
  return result.value;
}

/** Client-side navigation keeps the unlocked demo session (a full reload would lock the vault). */
const goTo = (cdp, route) =>
  evaluate(cdp, `history.pushState({}, '', ${JSON.stringify(route)}); dispatchEvent(new PopStateEvent('popstate')); true`);

async function capture(cdp, file, format = 'webp') {
  const { data } = await cdp.send('Page.captureScreenshot', { format, quality: format === 'png' ? undefined : 74 });
  await writeFile(file, Buffer.from(data, 'base64'));
  console.log(`  ✓ ${path.relative(process.cwd(), file)}`);
}

async function main() {
  const chrome = await findChrome();
  const profileDir = await mkdtemp(path.join(tmpdir(), 'glassfolio-shots-'));
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profileDir}`,
      '--hide-scrollbars',
      // The README mockup is a local file that loads the Inter font from node_modules
      '--allow-file-access-from-files',
      '--no-first-run',
      '--no-default-browser-check',
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  try {
    const cdp = connect(await waitForDebugger());
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, mobile: false });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await mkdir(OUT_DIR, { recursive: true });

    console.log(`Signing in to the demo account on ${BASE_URL} …`);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/?demo=1&theme=${THEME}&lang=${LANG}` });
    await sleep(6000);
    // Refuse optional analytics if the consent banner is shown (it would cover the page).
    await evaluate(
      cdp,
      `(() => { const b = [...document.querySelectorAll('button')].find((x) => /refuse|refuser/i.test(x.textContent)); b?.click(); return Boolean(b); })()`
    );

    for (const shot of SCREENSHOT_SHOTS) {
      await goTo(cdp, shot.path);
      if (shot.openAssistant) {
        await sleep(1500);
        // Fold the navigation sidebar (the first button of the sidebar) so the page keeps its width next to the panel.
        await evaluate(cdp, `(() => { const b = document.querySelector('aside button'); b?.click(); return Boolean(b); })()`);
        await evaluate(
          cdp,
          `(() => { const b = [...document.querySelectorAll('button')].find((x) => /assistant/i.test(x.textContent)); b?.click(); return Boolean(b); })()`
        );
      }
      if (shot.ask) {
        await sleep(2000);
        await evaluate(
          cdp,
          `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(shot.ask)})); b?.click(); return Boolean(b); })()`
        );
      }
      await sleep(shot.settleMs);
      await capture(cdp, path.join(OUT_DIR, `${shot.name}.webp`));
      if (shot.openAssistant) await evaluate(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true`);
    }

    // The hero, the Open Graph card (the same image, 1200×630) and the GitHub social preview come from the English set only.
    if (LANG === 'en') {
      // README hero: the fresh screenshots composed in browser frames (scripts/readme-mockup.html).
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1.5, mobile: false });
      await cdp.send('Page.navigate', { url: pathToFileURL(README_MOCKUP).href });
      await sleep(2000);
      await capture(cdp, README_HERO);
      // Link preview card: the hero cropped to 1200×630 (clip of 1600×840, scaled by 0.75).
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: 0, y: 30, width: 1600, height: 840, scale: 0.75 },
      });
      await writeFile(OG_COVER, Buffer.from(data, 'base64'));
      console.log(`  ✓ ${path.relative(process.cwd(), OG_COVER)}`);
      // GitHub social preview: the #social layout of the same mockup, at its exact size.
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 640, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Page.navigate', { url: `${pathToFileURL(README_MOCKUP).href}#social` });
      await sleep(2000);
      await capture(cdp, SOCIAL_PREVIEW, 'png');
    }
    cdp.close();
  } finally {
    const exited = new Promise((resolve) => browser.once('exit', resolve));
    browser.kill();
    await exited;
    await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
