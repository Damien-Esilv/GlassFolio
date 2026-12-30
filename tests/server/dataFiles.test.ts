/** Data written by the version already installed (1.1.0): every vault opens, and the files keep their shape. */
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { startServer, temporaryFolder, vaultOf, type RunningServer, type VaultClient } from './serverKit';

const SAMPLE = path.join(process.cwd(), 'tests/fixtures/server-data-1.1.0');
const [MAIN, FAMILY, CUT] = JSON.parse(fs.readFileSync(path.join(SAMPLE, 'vault-profiles.json'), 'utf8')).profiles.map((profile: { id: string }) => profile.id);
const CUT_EMOJI = '\ud83d';

let server: RunningServer;
let vault: VaultClient;
beforeEach(async () => {
  const dataDir = temporaryFolder('sample');
  fs.cpSync(SAMPLE, dataDir, { recursive: true });
  server = await startServer({ dataDir });
  vault = vaultOf(server);
});

const read = (name: string): any => JSON.parse(fs.readFileSync(path.join(server.dataDir, name), 'utf8'));

describe('a folder of GlassFolio 1.1.0', () => {
  it('opens on the last vault, with every vault in the list', async () => {
    const snapshot = await vault.read();
    expect(snapshot).toMatchObject({ activeVaultId: FAMILY, revision: 1, records: { glassfolio_user: 'é "quoted" \\ / \u2028 😀\n' } });
    // The third name was cut at 64 units in the middle of an emoji: half a character must not hide the vaults
    expect(snapshot.profiles.map((profile: { id: string; name: string; initialized: boolean }) => [profile.id, profile.name, profile.initialized])).toEqual([
      [MAIN, 'Patrimoine & Cie', true],
      [FAMILY, 'Été en famille 😀', true],
      [CUT, `${'a'.repeat(63)}${CUT_EMOJI}`, true],
    ]);
    expect((await server.request('/health')).json().persistence).toMatchObject({ records: 2, profilesCount: 3 });
  });

  it('opens each vault with its own records', async () => {
    const open = async (vaultId: string) => (await vault.profiles({ action: 'select', vaultId })).json().records;
    expect(await open(MAIN)).toEqual({
      gf_vault_header: '{"v":1,"kdf":"argon2id"}',
      glassfolio_user: 'cipher-main',
      gf_totp_enrolled: 'true',
      glassfolio_goals: '{"v":1,"alg":"A256GCM","iv":"aXY=","ct":"Y3Q="}',
    });
    expect((await open(CUT)).glassfolio_user).toBe('cipher-cut');
    expect(await open('demo')).toEqual({ glassfolio_user: 'demo-user' });
  });

  it('writes files that version 1.1.0 can still read', async () => {
    await vault.write({ set: { glassfolio_goals: 'new' } });
    await vault.profiles({ action: 'rename', vaultId: MAIN, name: 'Main' });
    const store = read(`vault-store-${FAMILY}.json`);
    expect(Object.keys(store)).toEqual(['schema', 'revision', 'updatedAt', 'records']);
    expect(store).toMatchObject({ schema: 1, revision: 2, records: { gf_vault_header: '{"v":1}', glassfolio_user: 'é "quoted" \\ / \u2028 😀\n', glassfolio_goals: 'new' } });
    const list = read('vault-profiles.json');
    expect(list).toMatchObject({ schema: 1, activeVaultId: FAMILY, lastPersonalVaultId: FAMILY });
    expect(list.profiles.map((profile: { name: string }) => profile.name)).toEqual(['Main', 'Été en famille 😀', `${'a'.repeat(63)}${CUT_EMOJI}`]);
    expect(Object.keys(list.profiles[0])).toEqual(['id', 'name', 'createdAt', 'updatedAt']);
  });
});

describe('a damaged list of vaults', () => {
  it.each(['garbage', '{"profiles":[]}', '{"profiles":[{"id":"../x","name":"x"}]}', 'null'])('falls back to the first vault (%s) and keeps the files', async (content) => {
    const dataDir = temporaryFolder('damaged');
    fs.cpSync(SAMPLE, dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'vault-profiles.json'), content);
    const damaged = await startServer({ dataDir });
    expect(await vaultOf(damaged).read()).toMatchObject({ activeVaultId: 'default', records: { glassfolio_user: 'cipher-main' } });
    expect(fs.readdirSync(dataDir)).toContain(`vault-store-${FAMILY}.json`);
  });

  it('drops an entry that names no file, and opens the first vault when the last one is gone', async () => {
    const dataDir = temporaryFolder('partial');
    fs.cpSync(SAMPLE, dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'vault-profiles.json'), JSON.stringify({ activeVaultId: 'gone', profiles: [null, 3, { id: 'demo', name: 'x' }, { id: 'default' }, { id: FAMILY, name: '  ' }] }));
    const partial = await vaultOf(await startServer({ dataDir })).read();
    expect(partial.activeVaultId).toBe('default');
    expect(partial.profiles.map((profile: { id: string; name: string }) => [profile.id, profile.name])).toEqual([['default', 'Local Vault'], [FAMILY, 'Local Vault']]);
  });
});

describe('text that is not quite text', () => {
  it('half an emoji inside a record is given back as it was sent', async () => {
    expect((await vault.write({ set: { glassfolio_user: `x${CUT_EMOJI}` } })).status).toBe(200);
    expect((await vault.read()).records.glassfolio_user).toBe(`x${CUT_EMOJI}`);
  });
});
