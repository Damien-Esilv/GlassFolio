#!/usr/bin/env node
/**
 * Start-up test of the published images (TGLA-265), run by .github/workflows/docker-publish.yml before anything
 * is pushed: an image only leaves if both containers of docker/compose.yaml start healthy and work together.
 *
 * It starts docker/compose.yaml with the given images on a throw-away project (its own name, containers, volumes
 * and port, so an installed GlassFolio on the same machine is never touched), then checks:
 *   - both containers healthy; the app serves its shell; the app reaches the bank worker with the shared token;
 *   - the bank worker loads its bank modules;
 *   - a vault record survives replacing the containers, like an update (`docker compose up -d --force-recreate`);
 *   - the app refuses to start when published beyond loopback without an access token.
 *
 * Usage: GLASSFOLIO_IMAGE=glassfolio:smoke GLASSFOLIO_WOOB_IMAGE=glassfolio:smoke-woob node scripts/smoke-release-compose.mjs
 *        (or npm run docker:smoke:release, which builds both images first)
 * Env:   SMOKE_PORT (default: random in 38000-38999), SMOKE_TIMEOUT_S (default 240)
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appImage = process.env.GLASSFOLIO_IMAGE;
const woobImage = process.env.GLASSFOLIO_WOOB_IMAGE;
if (!appImage || !woobImage) {
  console.error('Set GLASSFOLIO_IMAGE and GLASSFOLIO_WOOB_IMAGE to the images to test.');
  process.exit(2);
}

const project = `glassfolio-smoke-${randomBytes(4).toString('hex')}`;
const port = Number(process.env.SMOKE_PORT ?? 38000 + Math.floor(Math.random() * 1000));
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_S ?? 240) * 1000;
const base = `http://127.0.0.1:${port}`;
const appContainer = `${project}-app`;
const woobContainer = `${project}-woob`;

/** The release compose file, renamed so nothing collides with an installed GlassFolio */
const workDir = mkdtempSync(path.join(tmpdir(), 'glassfolio-smoke-'));
const composeFile = path.join(workDir, 'compose.yaml');
writeFileSync(
  composeFile,
  readFileSync(path.join(root, 'docker/compose.yaml'), 'utf8')
    .replace(/^name: glassfolio$/m, `name: ${project}`)
    .replace('container_name: glassfolio-app', `container_name: ${appContainer}`)
    .replace('container_name: glassfolio-woob', `container_name: ${woobContainer}`),
);
const composeEnv = { ...process.env, GLASSFOLIO_IMAGE: appImage, GLASSFOLIO_WOOB_IMAGE: woobImage, GLASSFOLIO_PORT: String(port) };

const run = (command, args, { env = process.env, allowFail = false } = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', env });
  if (result.status !== 0 && !allowFail) throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  return result;
};
const compose = (args, options = {}) => run('docker', ['compose', '-f', composeFile, ...args], { env: composeEnv, ...options });

const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) console.log(`  ✓ ${label}`);
  else {
    failures.push(`${label}${detail ? `: ${detail}` : ''}`);
    console.log(`  ✗ ${label}${detail ? `: ${detail}` : ''}`);
  }
};

const health = (container) => run('docker', ['inspect', '-f', '{{.State.Health.Status}}', container], { allowFail: true }).stdout.trim();
const waitHealthy = async () => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const states = [health(appContainer), health(woobContainer)];
    if (states.every((state) => state === 'healthy')) return;
    if (states.includes('unhealthy')) break;
    await sleep(2000);
  }
  throw new Error(`containers not healthy (app: ${health(appContainer)}, woob: ${health(woobContainer)})\n${compose(['logs', '--tail', '40'], { allowFail: true }).stdout}`);
};

const vault = (init = {}) =>
  fetch(`${base}/api/local-vault${init.method === 'POST' ? '/batch' : ''}`, {
    ...init,
    headers: { 'X-GlassFolio-Local': '1', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });

try {
  console.log(`Starting ${project} on ${base} with ${appImage} and ${woobImage}`);
  compose(['up', '-d']);
  await waitHealthy();
  check('both containers are healthy', true);

  const healthRes = await fetch(`${base}/health`);
  check('the app answers on /health', healthRes.status === 200, String(healthRes.status));
  const shell = await (await fetch(`${base}/`)).text();
  check('the app serves its interface', shell.includes('<div id="root"'));

  const reach = run('docker', ['exec', appContainer, 'wget', '-q', '-O-', 'http://woob:47832/health'], { allowFail: true });
  check('the app reaches the bank worker on the Compose network', reach.status === 0 && reach.stdout.includes('"ok":true'), reach.stderr);
  const token = run('docker', ['exec', appContainer, 'sh', '-c', 'test -s /run/glassfolio-token/token && echo present'], { allowFail: true });
  check('the bank worker shared its token with the app', token.stdout.trim() === 'present');

  const status = run('docker', ['exec', woobContainer, 'python', '-I', '-B', '-m', 'glassfolio_woob', 'status'], { allowFail: true });
  let banks = 0;
  try {
    banks = JSON.parse(status.stdout).banks?.length ?? 0;
  } catch { /* reported below */ }
  check('the bank worker loads its bank modules', banks >= 50, `${banks} loaded`);

  const written = await vault({ method: 'POST', body: JSON.stringify({ set: { glassfolio_smoke_probe: 'ciphertext-probe' } }) });
  check('writes a vault record', written.status === 200, String(written.status));

  // An update replaces the containers; the volumes stay
  compose(['up', '-d', '--force-recreate']);
  await waitHealthy();
  const after = await (await vault()).json();
  check('the record survives replacing the containers (an update)', after.records?.glassfolio_smoke_probe === 'ciphertext-probe');

  const exposed = run('docker', ['run', '--rm', '-e', 'PUBLISHED_BIND=0.0.0.0', '-e', 'ACCESS_TOKEN=', appImage], { allowFail: true });
  check('the app refuses an exposure without access token', exposed.status === 1 && exposed.stderr.includes('Refusing to start'), `exit ${exposed.status}`);
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
  console.error(error);
} finally {
  compose(['down', '-v', '--remove-orphans'], { allowFail: true });
  rmSync(workDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\nRelease compose test FAILED (${failures.length} issue(s)).`);
  process.exit(1);
}
console.log('\nRelease compose test passed: both images can be published.');
