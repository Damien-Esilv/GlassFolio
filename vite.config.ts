import fs from 'fs';
import path from 'path';
import { build, defineConfig, normalizePath, type Plugin, type Rolldown } from 'vite';
import react from '@vitejs/plugin-react';
import { localVaultPlugin } from './server/viteLocalVaultPlugin.mjs';
import { FIRST_SCREENS } from './src/config/firstScreens.ts';

/**
 * The README illustrations live in public/screenshots so they have one home next to the showcase set,
 * but the site never serves them: keep them out of the build to leave the screenshot budget to the pages.
 * The en/ and fr/ sets are served: the showcase shows the screenshots of the visitor's language.
 * Presentation.png is the GitHub social preview, uploaded by hand in the repository settings.
 * Kept here, not imported: the Docker image builds from an allow-list of files (tests/unit/scripts/screenshots.test.ts).
 */
const README_ONLY_ASSETS = ['screenshots/readme-hero.webp', 'screenshots/Presentation.png'];
/** Brand icons of the public sync and AI pages (TGLA-263): the app-only builds (Docker, desktop, app.glassfolio.dev) never show them. */
const SHOWCASE_ONLY_ASSETS = ['brands'];
const excludeReadmeAssets = (): Plugin => {
  let outDir = 'dist';
  return {
    name: 'glassfolio-exclude-readme-assets',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const appOnly = process.env.VITE_APP_TARGET === 'app';
      for (const asset of [...README_ONLY_ASSETS, ...(appOnly ? SHOWCASE_ONLY_ASSETS : [])]) {
        fs.rmSync(path.join(outDir, asset), { recursive: true, force: true });
      }
    },
  };
};

const alias = { '@': path.resolve(import.meta.dirname, 'src') };

/** These modules only describe data: a build that checks none of it (the public site) leaves them out, and zod with them */
const treeshake: Rolldown.InputOptions['treeshake'] = {
  moduleSideEffects: [{ test: /[\\/]src[\\/]services[\\/]contracts[\\/]/, sideEffects: false }],
};

/**
 * The first screen in a few files (TGLA-446). Left to itself the build makes forty of them, which a phone opens more
 * slowly than their weight says. So a first build, kept in memory, tells which modules the first screen needs, and the
 * real one puts these together. The libraries are apart: a release that only changes the app leaves them in the cache.
 */
const firstScreenFiles = async (mode: string): Promise<Rolldown.CodeSplittingGroup[]> => {
  const target = process.env.VITE_APP_TARGET;
  if (target !== 'app' && target !== 'showcase') return [];
  const { shell, page, texts } = FIRST_SCREENS[target];
  const { output } = await build({
    configFile: false,
    root: import.meta.dirname,
    mode,
    logLevel: 'error',
    plugins: [react()],
    resolve: { alias },
    build: { write: false, copyPublicDir: false, minify: false, reportCompressedSize: false, rolldownOptions: { treeshake } },
  }) as Rolldown.RolldownOutput;
  const chunks = new Map(output.flatMap((file) => (file.type === 'chunk' ? [[file.fileName, file] as const] : [])));

  /** Every module in the browser once these ones are there */
  const modulesWith = (files: readonly string[]): Set<string> => {
    const wanted = new Set(files.map((file) => normalizePath(path.join(import.meta.dirname, file))));
    const needed = new Set([...chunks.values()].filter(({ moduleIds }) => moduleIds.some((id) => wanted.has(normalizePath(id)))).map(({ fileName }) => fileName));
    // A set gives the names that are added while it is read
    for (const name of needed) chunks.get(name)?.imports.forEach((imported) => needed.add(imported));
    return new Set([...needed].flatMap((name) => chunks.get(name)?.moduleIds ?? []));
  };
  const inShell = modulesWith(shell);
  const inPage = modulesWith([page]);
  const isLibrary = (id: string): boolean => /[\\/]node_modules[\\/]/.test(id);
  const startupTexts = new RegExp(`[\\\\/]locales[\\\\/](\\w+)[\\\\/](?:${texts.join('|')})\\.json$`);

  const group = (priority: number, debugName: string, name: (id: string) => string | null): Rolldown.CodeSplittingGroup => (
    { name, priority, debugName, includeDependenciesRecursively: false }
  );
  return [
    group(3, 'texts', (id) => { const language = startupTexts.exec(id)?.[1]; return language ? `texts-${language}` : null; }),
    group(2, 'shell', (id) => (inShell.has(id) ? (isLibrary(id) ? 'libraries' : target) : null)),
    group(1, 'page', (id) => (inPage.has(id) ? (isLibrary(id) ? 'home-libraries' : 'home') : null)),
  ];
};

const DEFAULT_DEV_PORT = Number(process.env.GLASSFOLIO_PORT) || 3780;

export default defineConfig(async ({ command, mode, isSsrBuild }) => ({
  server: {
    port: DEFAULT_DEV_PORT,
    host: process.env.GLASSFOLIO_DEV_HOST || '127.0.0.1',
    proxy: {
      // Proxy Yahoo Finance requests in dev to avoid CORS / 403 issues
      '/yf': {
        target: 'https://query1.finance.yahoo.com',
        changeOrigin: true,
        rewrite: (path: string) => path.replace(/^\/yf/, ''),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Referer': 'https://finance.yahoo.com',
        },
      },
    },
  },
  preview: {
    port: DEFAULT_DEV_PORT,
    host: process.env.GLASSFOLIO_PREVIEW_HOST || '127.0.0.1',
  },
  plugins: [react(), localVaultPlugin(), excludeReadmeAssets()],
  build: {
    rolldownOptions: {
      treeshake,
      output: { codeSplitting: { groups: command === 'build' && !isSsrBuild ? await firstScreenFiles(mode) : [] } },
    },
  },
  resolve: { alias },
}));
