/**
 * Weight of the first screen (TGLA-446): what is downloaded before the dashboard, or the home page of the site, compared
 * with a limit. It decides how fast the app opens: when it grows, put the new code behind the page that needs it rather
 * than raise the limit. Which modules may be there is checked on the source (tests/unit/standards/startupModules.test.ts).
 *
 *   node scripts/check-startup-weight.mjs [local] [cloud-app] [showcase]
 */
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { build, runnerImport } from 'vite';
import { startupReport } from './lib/startupWeight.mjs';

const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// runnerImport would leave Node in development mode, and React with it
process.env.NODE_ENV = 'production';
const { module: { FIRST_SCREENS } } = await runnerImport(path.join(folder, 'src/config/firstScreens.ts'));

/** One language is downloaded; French is the longer one */
const rootsOf = ({ shell, page, texts }) => [...shell, page, ...texts.map(group => `locales/fr/${group}.json`)];
const APP = { roots: rootsOf(FIRST_SCREENS.app), absent: [FIRST_SCREENS.showcase.page], limits: { kb: 400, files: 10 } };
const SITE = { roots: rootsOf(FIRST_SCREENS.showcase), absent: [FIRST_SCREENS.app.page], limits: { kb: 200, files: 10 } };
const TARGETS = {
  local: { ...APP, env: { VITE_DEPLOYMENT_MODE: 'local', VITE_APP_TARGET: 'app' } },
  'cloud-app': { ...APP, env: { VITE_DEPLOYMENT_MODE: 'cloud', VITE_APP_TARGET: 'app' } },
  showcase: { ...SITE, env: { VITE_DEPLOYMENT_MODE: 'cloud', VITE_APP_TARGET: 'showcase' } },
};

const asked = process.argv.slice(2);
const unknown = asked.filter(name => !(name in TARGETS));
if (unknown.length > 0) {
  console.error(`Unknown build: ${unknown.join(', ')}. Known: ${Object.keys(TARGETS).join(', ')}`);
  process.exit(2);
}

let failed = false;
for (const name of asked.length > 0 ? asked : Object.keys(TARGETS)) {
  const { env, ...screen } = TARGETS[name];
  Object.assign(process.env, env);
  // Nothing is written: dist/ stays as the last build left it
  const { output } = await build({ root: folder, logLevel: 'warn', build: { write: false, copyPublicDir: false, reportCompressedSize: false, outDir: path.join(os.tmpdir(), 'glassfolio-startup-weight') } });
  const { files, kb, problems } = startupReport({ output, folder, ...screen });
  console.log(`\n${name}: ${kb.toFixed(1)} KB in ${files.length} files before the first screen (limits: ${screen.limits.kb} KB, ${screen.limits.files} files)`);
  files.forEach(file => console.log(`${file.kb.toFixed(1).padStart(8)}  ${file.file}`));
  problems.forEach(problem => console.error(`  ✗ ${problem}`));
  failed ||= problems.length > 0;
}
process.exit(failed ? 1 : 0);
