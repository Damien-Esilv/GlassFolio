/** Several people on one server: each vault keeps its own file, and none is ever opened or lost by mistake. */
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_HEADERS, startServer, vaultOf, type RunningServer, type VaultClient } from './serverKit';

const NEW_ID = /^vault-[0-9a-f]{12}$/;
const HEADER = { gf_vault_header: '{"v":1}' };

let server: RunningServer;
let vault: VaultClient;
beforeEach(async () => {
  server = await startServer();
  vault = vaultOf(server);
});

const files = (): string[] => fs.readdirSync(server.dataDir).filter((name) => name.startsWith('vault-')).sort();
const namesOf = (snapshot: any): string[] => snapshot.profiles.map((profile: { name: string }) => profile.name);

/** Two vaults in use, "Alpha" (the first file) and "Beta"; Beta is open. */
const twoVaults = async (): Promise<string> => {
  await vault.profiles({ action: 'create', name: 'Alpha' });
  await vault.write({ set: { ...HEADER, glassfolio_user: 'alpha' } });
  const beta = (await vault.profiles({ action: 'create', name: 'Beta' })).json();
  await vault.write({ set: { ...HEADER, glassfolio_user: 'beta' } });
  return beta.activeVaultId;
};

describe('creating a vault', () => {
  it('starts with one empty vault that the first creation names', async () => {
    const [first] = (await vault.read()).profiles;
    expect(first).toEqual({ id: 'default', name: 'Local Vault', initialized: false, createdAt: expect.any(String), updatedAt: expect.any(String) });
    const created = await vault.profiles({ action: 'create', name: '  Alpha  ' });
    expect(created.status).toBe(200);
    expect(created.json()).toMatchObject({ activeVaultId: 'default', revision: 0, records: {}, profiles: [{ id: 'default', name: 'Alpha', initialized: false }] });
  });

  it('gives the next vault its own file, and leaves the first one untouched', async () => {
    const beta = await twoVaults();
    expect(beta).toMatch(NEW_ID);
    const snapshot = await vault.read();
    expect(snapshot.records).toEqual({ ...HEADER, glassfolio_user: 'beta' });
    expect(snapshot.profiles).toMatchObject([{ id: 'default', name: 'Alpha', initialized: true }, { id: beta, name: 'Beta', initialized: true }]);
    expect(files()).toEqual(['vault-profiles.json', `vault-store-${beta}.json`, `vault-store-${beta}.json.bak`, 'vault-store.json', 'vault-store.json.bak']);
    const alpha = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'vault-store.json'), 'utf8'));
    expect(alpha.records.glassfolio_user).toBe('alpha');
  });

  it('reuses a vault that was created and never opened, instead of piling them up', async () => {
    await vault.profiles({ action: 'create', name: 'Alpha' });
    await vault.write({ set: HEADER });
    const abandoned = (await vault.profiles({ action: 'create', name: 'First try' })).json();
    const again = (await vault.profiles({ action: 'create', name: 'Second try' })).json();
    expect(again.activeVaultId).toBe(abandoned.activeVaultId);
    expect(namesOf(again)).toEqual(['Alpha', 'Second try']);
  });

  it('keeps a name to 64 characters and refuses an empty one', async () => {
    const created = (await vault.profiles({ action: 'create', name: `${'x'.repeat(70)}` })).json();
    expect(namesOf(created)).toEqual(['x'.repeat(64)]);
    for (const name of ['', '   ', 12, null, undefined]) expect((await vault.profiles({ action: 'create', name })).status).toBe(400);
  });
});

describe('changing vault', () => {
  it('opens the records of that vault, still after a restart', async () => {
    const beta = await twoVaults();
    const alpha = (await vault.profiles({ action: 'select', vaultId: 'default' })).json();
    expect(alpha.records.glassfolio_user).toBe('alpha');
    await server.stop();
    const again = vaultOf(await startServer({ dataDir: server.dataDir }));
    expect(await again.read()).toMatchObject({ activeVaultId: 'default', records: { glassfolio_user: 'alpha' } });
    expect((await again.profiles({ action: 'select', vaultId: beta })).json().records.glassfolio_user).toBe('beta');
  });

  it('opens the demo apart, then comes back to the last personal vault', async () => {
    const beta = await twoVaults();
    const demo = (await vault.profiles({ action: 'select', vaultId: 'demo' })).json();
    expect(demo).toMatchObject({ activeVaultId: 'demo', records: {} });
    expect(namesOf(demo)).toEqual(['Alpha', 'Beta']);
    await vault.write({ set: { glassfolio_user: 'demo' } });
    expect(files()).toContain('vault-store-demo.json');
    const back = (await vault.profiles({ action: 'select', vaultId: 'personal' })).json();
    expect(back).toMatchObject({ activeVaultId: beta, records: { glassfolio_user: 'beta' } });
  });

  it.each([
    ['an unknown vault', 'vault-000000000000', 404],
    ['a file elsewhere', '../../etc/passwd', 404],
    ['no name', '', 400],
    ['nothing', undefined, 400],
  ])('refuses %s', async (_name, vaultId, status) => {
    expect((await vault.profiles({ action: 'select', vaultId })).status).toBe(status);
    expect((await vault.read()).activeVaultId).toBe('default');
  });
});

describe('renaming a vault', () => {
  it('renames the open one, or the one that is named', async () => {
    const beta = await twoVaults();
    expect(namesOf((await vault.profiles({ action: 'rename', name: 'Beta 2' })).json())).toEqual(['Alpha', 'Beta 2']);
    expect(namesOf((await vault.profiles({ action: 'rename', vaultId: 'active', name: 'Beta 3' })).json())).toEqual(['Alpha', 'Beta 3']);
    const renamed = (await vault.profiles({ action: 'rename', vaultId: 'default', name: 'Alpha 2' })).json();
    expect(namesOf(renamed)).toEqual(['Alpha 2', 'Beta 3']);
    expect(renamed.activeVaultId).toBe(beta);
  });

  it('from the demo, renames the last personal vault', async () => {
    await twoVaults();
    await vault.profiles({ action: 'select', vaultId: 'demo' });
    expect(namesOf((await vault.profiles({ action: 'rename', name: 'Beta 2' })).json())).toEqual(['Alpha', 'Beta 2']);
  });

  it('refuses an empty name and an unknown vault', async () => {
    expect((await vault.profiles({ action: 'rename', name: ' ' })).status).toBe(400);
    expect((await vault.profiles({ action: 'rename', vaultId: 'vault-000000000000', name: 'x' })).status).toBe(404);
  });
});

describe('deleting a vault', () => {
  it('removes its files for good and opens the first of the others', async () => {
    const beta = await twoVaults();
    const left = (await vault.profiles({ action: 'delete', vaultId: beta })).json();
    expect(left).toMatchObject({ activeVaultId: 'default', records: { glassfolio_user: 'alpha' } });
    expect(namesOf(left)).toEqual(['Alpha']);
    expect(files()).toEqual(['vault-profiles.json', 'vault-store.json', 'vault-store.json.bak']);
  });

  it('leaves an empty vault when the last one goes', async () => {
    await vault.write({ set: HEADER });
    const left = (await vault.profiles({ action: 'delete', vaultId: 'active' })).json();
    expect(left).toMatchObject({ activeVaultId: 'default', revision: 0, records: {}, profiles: [{ id: 'default', name: 'Local Vault', initialized: false }] });
    expect(files()).toEqual(['vault-profiles.json']);
  });

  it('empties the demo without touching the personal vaults', async () => {
    const beta = await twoVaults();
    await vault.profiles({ action: 'select', vaultId: 'demo' });
    await vault.write({ set: { glassfolio_user: 'demo' } });
    const left = (await vault.profiles({ action: 'delete', vaultId: 'demo' })).json();
    expect(left).toMatchObject({ activeVaultId: beta, records: { glassfolio_user: 'beta' } });
    expect(files()).not.toContain('vault-store-demo.json');
  });

  it('refuses an unknown vault', async () => {
    expect((await vault.profiles({ action: 'delete', vaultId: 'vault-000000000000' })).status).toBe(404);
    expect((await vault.profiles({ action: 'delete', vaultId: '../vault-store' })).status).toBe(404);
  });
});

describe('refused requests', () => {
  it('an unknown action, a list, nothing, another content type, another method, more than 64 KB', async () => {
    for (const body of [{ action: 'empty' }, {}, [], null]) expect((await vault.profiles(body)).status).toBe(400);
    expect((await vault.profiles({ action: 'create', name: 'x' }, { 'Content-Type': 'text/plain' })).status).toBe(415);
    const get = await server.request('/api/local-vault/profiles', { headers: APP_HEADERS });
    expect([get.status, get.headers.allow]).toEqual([405, 'POST']);
    const tooBig = await vault.profiles({ action: 'create', name: 'x'.repeat(65 * 1024) }).catch(() => null);
    expect(tooBig === null || tooBig.status === 413).toBe(true);
    expect(files()).toEqual([]);
  });
});
