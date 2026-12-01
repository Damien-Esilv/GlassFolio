/**
 * Self-hosting with Docker (TGLA-265): the published images (docker/compose.yaml) and the build from the source
 * (docker-compose.yml) start the same two hardened containers, the app and its French banks worker; the release
 * workflow publishes both images for amd64 and arm64 only on a published release; the server refuses to start
 * when the compose file exposes it beyond the machine without an access token.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { DOCKER_COMPOSE_RELEASE_URL, GHCR_PACKAGE, GHCR_WOOB_TAG_SUFFIX } from '../../../src/config/project';

const root = path.resolve(__dirname, '../../..');
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');
const releaseCompose = read('docker/compose.yaml');
const sourceCompose = read('docker-compose.yml');
const workflow = read('.github/workflows/docker-publish.yml');

const count = (text: string, pattern: RegExp): number => (text.match(new RegExp(pattern.source, 'gm')) ?? []).length;

describe('Docker compose files', () => {
  for (const [name, compose] of [['docker/compose.yaml', releaseCompose], ['docker-compose.yml', sourceCompose]] as const) {
    it(`${name}: starts the app and the bank worker together, hardened, on loopback by default`, () => {
      expect(compose).toMatch(/^ {2}glassfolio:$/m);
      expect(compose).toMatch(/^ {2}woob:$/m);
      // Woob is no longer an opt-in profile
      expect(compose).not.toMatch(/profiles:/);
      expect(compose).toContain('- "${GLASSFOLIO_BIND:-127.0.0.1}:${GLASSFOLIO_PORT:-3780}:8080"');
      // The server sees the published address and refuses an exposure without token
      expect(compose).toContain('PUBLISHED_BIND: ${GLASSFOLIO_BIND:-127.0.0.1}');
      expect(compose).toContain('ACCESS_TOKEN: ${GLASSFOLIO_ACCESS_TOKEN:-}');
      expect(compose).toContain('GLASSFOLIO_WOOB_URL: http://woob:47832');
      for (const rule of [/read_only: true/, /- ALL$/, /- no-new-privileges:true/, /mem_limit: 512m/]) {
        expect(count(compose, rule), `${name} ${rule}`).toBe(2);
      }
      // Only the app publishes a port
      expect(count(compose, /^ {4}ports:$/)).toBe(1);
    });
  }

  it('docker/compose.yaml pulls the published images and builds nothing', () => {
    expect(releaseCompose).not.toMatch(/^\s+build:/m);
    // One package: the bank worker is the app's tag followed by -woob
    expect(releaseCompose).toContain(`image: \${GLASSFOLIO_IMAGE:-${GHCR_PACKAGE}:\${GLASSFOLIO_VERSION:-latest}}`);
    expect(releaseCompose).toContain(`image: \${GLASSFOLIO_WOOB_IMAGE:-${GHCR_PACKAGE}:\${GLASSFOLIO_VERSION:-latest}${GHCR_WOOB_TAG_SUFFIX}}`);
    expect(releaseCompose).not.toContain('ghcr.io/damien-esilv/glassfolio-woob');
    // Same project name as a clone into GlassFolio/, so the volume names of the README hold for both ways
    expect(releaseCompose).toMatch(/^name: glassfolio$/m);
  });

  it('docker-compose.yml builds both images from the repository', () => {
    expect(sourceCompose).toContain('dockerfile: docker/Dockerfile');
    expect(sourceCompose).toContain('dockerfile: docker/woob.Dockerfile');
  });
});

describe('Release workflow of the images', () => {
  it('runs only on a published release, or by hand as a dry run by default', () => {
    expect(workflow).toMatch(/^ {2}release:\n {4}types: \[published\]$/m);
    expect(workflow).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(workflow).not.toMatch(/^ {2}(push|pull_request|schedule):/m);
    expect(workflow).toMatch(/push:\n\s+description: [^\n]+\n\s+type: boolean\n\s+default: false/);
  });

  it('builds both images for amd64 and arm64 and signs what it pushes', () => {
    expect(workflow).toContain('dockerfile: docker/Dockerfile');
    expect(workflow).toContain('dockerfile: docker/woob.Dockerfile');
    expect(workflow).toContain('platforms: linux/amd64,linux/arm64');
    expect(workflow).toContain("push: ${{ steps.plan.outputs.push == 'true' }}");
    expect(workflow).toContain('sbom: true');
    expect(workflow).toMatch(/cosign sign --yes "\$\{IMAGE\}@\$\{DIGEST\}"/);
    // One package for both images, the worker's tags suffixed
    expect(workflow).toContain(`images: ${GHCR_PACKAGE}\n`);
    expect(workflow).toContain(`suffix: ${GHCR_WOOB_TAG_SUFFIX}\n`);
    expect(workflow).toContain('suffix=${{ matrix.suffix }}');
    expect(workflow).not.toMatch(/ghcr\.io\/damien-esilv\/glassfolio-woob/);
  });

  it('publishes nothing until both images passed the start-up test together', () => {
    expect(workflow).toMatch(/^ {2}start-up-test:$/m);
    expect(workflow).toMatch(/^ {2}images:\n(?: {4}[^\n]*\n)*? {4}needs: start-up-test$/m);
    expect(workflow).toContain('run: node scripts/smoke-release-compose.mjs');
    const script = read('scripts/smoke-release-compose.mjs');
    // A throw-away project: an installed GlassFolio on the machine is never touched
    expect(script).toContain('.replace(/^name: glassfolio$/m, `name: ${project}`)');
    expect(script).toContain("compose(['down', '-v', '--remove-orphans']");
    for (const checkName of ['both containers are healthy', 'reaches the bank worker', 'survives replacing the containers', 'refuses an exposure without access token']) {
      expect(script).toContain(checkName);
    }
    expect(JSON.parse(read('package.json')).scripts['docker:smoke:release']).toContain('node scripts/smoke-release-compose.mjs');
  });

  it('pins every action by commit and keeps the default token read-only', () => {
    const uses = workflow.match(/uses: [^\s]+/g) ?? [];
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}$/);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/m);
  });

  it('attaches the compose file the documentation downloads', () => {
    expect(DOCKER_COMPOSE_RELEASE_URL.endsWith('/releases/latest/download/compose.yaml')).toBe(true);
    expect(workflow).toContain('gh release upload "$TAG" docker/compose.yaml --clobber');
  });
});

describe('Server start-up guard', () => {
  it('refuses to start when published beyond loopback without an access token', () => {
    const result = spawnSync(process.execPath, ['server/docker-server.mjs'], {
      cwd: root,
      env: { ...process.env, PUBLISHED_BIND: '0.0.0.0', ACCESS_TOKEN: '', PORT: '0', DATA_DIR: path.join(root, 'node_modules/.cache/published-images-test') },
      encoding: 'utf8',
      timeout: 15_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Refusing to start');
  });
});
