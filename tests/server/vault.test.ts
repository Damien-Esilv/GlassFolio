/** The encrypted records on disk: written whole or not at all, never readable from another site. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_HEADERS, startServer, temporaryFolder, vaultOf, type RunningServer } from './serverKit';

const MB = 1024 * 1024;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const storeOf = (server: RunningServer): string => path.join(server.dataDir, 'vault-store.json');
const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, 'utf8'));
const quarantined = (dataDir: string): string[] => fs.readdirSync(dataDir).filter((name) => name.includes('.corrupt-'));

describe('reading and writing', () => {
  it('starts empty', async () => {
    const server = await startServer();
    const answer = await server.request('/api/local-vault', { headers: APP_HEADERS });
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(answer.json()).toMatchObject({ schema: 1, revision: 0, updatedAt: null, records: {}, activeVaultId: 'default' });
  });

  it('gives back every record as it was sent, after a restart too', async () => {
    const records = { glassfolio_user: 'cipher', gf_vault_header: '{"v":1,"note":"é \\" 😀"}', gf_totp_enrolled: 'true', gf_manual_price_history: '[]' };
    const server = await startServer();
    expect((await vaultOf(server).write({ set: records })).json()).toEqual({ ok: true, revision: 1 });
    expect((await vaultOf(server).read()).records).toEqual(records);
    await server.stop('SIGKILL');
    const saved = await vaultOf(await startServer({ dataDir: server.dataDir })).read();
    expect(saved).toMatchObject({ revision: 1, records });
    expect(saved.updatedAt).toMatch(ISO_TIME);
  });

  it('clears, then removes, then sets, as one single change', async () => {
    const server = await startServer();
    const vault = vaultOf(server);
    await vault.write({ set: { glassfolio_a: '1', glassfolio_b: '2' } });
    expect((await vault.write({ remove: ['glassfolio_a', 'glassfolio_never'] })).json().revision).toBe(2);
    expect((await vault.read()).records).toEqual({ glassfolio_b: '2' });
    expect((await vault.write({ clear: true, set: { glassfolio_c: '3' }, remove: ['glassfolio_c'] })).json().revision).toBe(3);
    expect((await vault.read()).records).toEqual({ glassfolio_c: '3' });
  });

  it('keeps both of two changes that arrive together', async () => {
    const server = await startServer();
    const keys = Array.from({ length: 12 }, (_, index) => `glassfolio_k${index}`);
    await Promise.all(keys.map((key) => vaultOf(server).write({ set: { [key]: key } })));
    const { records, revision } = await vaultOf(server).read();
    expect(Object.keys(records).sort()).toEqual([...keys].sort());
    expect(revision).toBe(12);
    expect(readJson(storeOf(server)).records).toEqual(records);
  });

  it('takes a large vault, and refuses a value or a request over its limit without touching the data', async () => {
    const server = await startServer();
    const vault = vaultOf(server);
    const large = 'x'.repeat(5 * MB);
    expect((await vault.write({ set: { glassfolio_a: large, glassfolio_b: large, glassfolio_c: large } })).status).toBe(200);
    const tooLong = await vault.write({ set: { glassfolio_a: `${large}x` } });
    expect(tooLong.status).toBe(400);
    expect(tooLong.json().error).toContain('glassfolio_a');
    // Node cuts the connection instead of answering: both protect the data
    const tooBig = await vault.write({ set: { glassfolio_a: 'x'.repeat(21 * MB) } }).catch(() => null);
    expect(tooBig === null || tooBig.status === 413).toBe(true);
    const { records, revision } = await vault.read();
    expect(revision).toBe(1);
    expect(records.glassfolio_a).toHaveLength(5 * MB);
  });
});

describe('refused requests', () => {
  it.each<[string, unknown, number]>([
    ['a key outside the list', { set: { evil: 'x' } }, 400],
    ['a device preference', { set: { gf_public_theme: 'dark' } }, 400],
    ['a key that climbs folders', { set: { '../glassfolio_x': 'x' } }, 400],
    ['a key in capitals', { set: { Glassfolio_x: 'x' } }, 400],
    ['an empty name', { set: { glassfolio_: 'x' } }, 400],
    ['a value that is not text', { set: { glassfolio_a: 1 } }, 400],
    ['a list of values', { set: ['glassfolio_a'] }, 400],
    ['a removal that is not a list', { remove: 'glassfolio_a' }, 400],
    ['the removal of a key outside the list', { remove: ['evil'] }, 400],
    ['a "clear" that is not yes or no', { clear: 'yes' }, 400],
    ['a list', [], 400],
    ['nothing', null, 400],
  ])('%s', async (_name, batch, status) => {
    const server = await startServer();
    await vaultOf(server).write({ set: { glassfolio_a: 'kept' } });
    const answer = await vaultOf(server).write(batch);
    expect(answer.status).toBe(status);
    expect(answer.json().error).toEqual(expect.any(String));
    expect(await vaultOf(server).read()).toMatchObject({ revision: 1, records: { glassfolio_a: 'kept' } });
  });

  it('a reserved word of the language is a key like any other: refused', async () => {
    const server = await startServer();
    const answer = await server.request('/api/local-vault/batch', { method: 'POST', headers: { ...APP_HEADERS, 'Content-Type': 'application/json' }, body: '{"set":{"__proto__":"x"}}' });
    expect(answer.status).toBe(400);
  });

  it('text that is not JSON, another content type, another method, an unknown address', async () => {
    const server = await startServer();
    const post = (body: string, type: string) => server.request('/api/local-vault/batch', { method: 'POST', headers: { ...APP_HEADERS, 'Content-Type': type }, body });
    expect((await post('{oops', 'application/json')).status).toBe(400);
    expect((await post('{}', 'text/plain')).status).toBe(415);
    expect((await post('{}', 'Application/JSON; charset=utf-8')).status).toBe(200);
    const put = await server.request('/api/local-vault', { method: 'PUT', headers: APP_HEADERS, body: '{}' });
    expect([put.status, put.headers.allow]).toEqual([405, 'GET']);
    const get = await server.request('/api/local-vault/batch', { headers: APP_HEADERS });
    expect([get.status, get.headers.allow]).toEqual([405, 'POST']);
    expect((await server.request('/api/local-vault/none', { headers: APP_HEADERS })).status).toBe(404);
  });
});

describe('who may call', () => {
  it.each<[string, Record<string, string>]>([
    ['without the header of the app', { 'X-GlassFolio-Local': '0' }],
    ['from another site', { 'Sec-Fetch-Site': 'cross-site' }],
    ['from a neighbouring subdomain', { 'Sec-Fetch-Site': 'same-site' }],
    ['from another origin', { Origin: 'https://evil.example' }],
    ['from an unreadable origin', { Origin: 'null' }],
    ['through a domain name made to point here', { Host: 'evil.example.com' }],
  ])('refuses a call %s', async (_name, headers) => {
    const server = await startServer();
    const read = await server.request('/api/local-vault', { headers: { ...APP_HEADERS, ...headers } });
    expect(read.status).toBe(403);
    expect((await vaultOf(server).write({ clear: true }, headers)).status).toBe(403);
    expect((await vaultOf(server).profiles({ action: 'delete', vaultId: 'default' }, headers)).status).toBe(403);
    expect((await vaultOf(server).read()).revision).toBe(0);
  });

  it('accepts the app itself, by any name of this machine', async () => {
    const server = await startServer();
    for (const host of ['localhost', `localhost:${server.port}`, `127.0.0.1:${server.port}`, `[::1]:${server.port}`, 'app.localhost', '192.168.1.20:3780']) {
      const answer = await server.request('/api/local-vault', { headers: { ...APP_HEADERS, Host: host, Origin: `http://${host}`, 'Sec-Fetch-Site': 'same-origin' } });
      expect([host, answer.status, answer.json().schema]).toEqual([host, 200, 1]);
    }
  });

  it('accepts the domain names that the operator listed', async () => {
    const server = await startServer({ env: { ALLOWED_HOSTS: 'finance.example.com, Other.example.com' } });
    const read = (host: string) => server.request('/api/local-vault', { headers: { ...APP_HEADERS, Host: host } });
    expect((await read('finance.example.com')).status).toBe(200);
    expect((await read('OTHER.example.com:8443')).status).toBe(200);
    expect((await read('third.example.com')).status).toBe(403);
  });
});

describe('files on disk', () => {
  it('leaves a readable store, the previous one as a backup, and no half-written file', async () => {
    const server = await startServer();
    await vaultOf(server).write({ set: { glassfolio_a: 'first' } });
    await vaultOf(server).write({ set: { glassfolio_a: 'second' } });
    const store = readJson(storeOf(server));
    expect(store).toEqual({ schema: 1, revision: 2, updatedAt: expect.stringMatching(ISO_TIME), records: { glassfolio_a: 'second' } });
    expect(readJson(`${storeOf(server)}.bak`)).toMatchObject({ revision: 1, records: { glassfolio_a: 'first' } });
    expect(fs.readdirSync(server.dataDir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('opens the backup when the store is damaged, and keeps the damaged file aside', async () => {
    const dataDir = temporaryFolder('data');
    const file = path.join(dataDir, 'vault-store.json');
    fs.writeFileSync(file, '{"schema":1,"revision":9,"records":{"glassfo');
    fs.writeFileSync(`${file}.bak`, JSON.stringify({ schema: 1, revision: 8, updatedAt: null, records: { glassfolio_a: 'saved' } }));
    const server = await startServer({ dataDir });
    expect(await vaultOf(server).read()).toMatchObject({ revision: 8, records: { glassfolio_a: 'saved' } });
    expect(quarantined(dataDir)).toEqual([expect.stringMatching(/^vault-store\.json\.corrupt-\d+$/)]);
    expect(fs.readFileSync(path.join(dataDir, quarantined(dataDir)[0]), 'utf8')).toContain('glassfo');
  });

  it.each([['garbage'], ['null'], ['[]'], ['{"records":null}'], ['{"records":"x"}']])('starts empty when nothing is readable (%s), without deleting anything', async (content) => {
    const dataDir = temporaryFolder('data');
    fs.writeFileSync(path.join(dataDir, 'vault-store.json'), content);
    const server = await startServer({ dataDir });
    expect((await vaultOf(server).read()).records).toEqual({});
    expect(quarantined(dataDir)).toHaveLength(1);
    expect((await vaultOf(server).write({ set: { glassfolio_a: '1' } })).status).toBe(200);
  });

  it('reads the oldest format, which held only the records', async () => {
    const dataDir = temporaryFolder('data');
    fs.writeFileSync(path.join(dataDir, 'vault-store.json'), JSON.stringify({ records: { glassfolio_a: 'old' } }));
    expect(await vaultOf(await startServer({ dataDir })).read()).toMatchObject({ revision: 0, updatedAt: null, records: { glassfolio_a: 'old' } });
  });

  it('says so when a change cannot be saved, and keeps the previous state', async () => {
    const server = await startServer();
    await vaultOf(server).write({ set: { glassfolio_a: 'kept' } });
    fs.chmodSync(server.dataDir, 0o500);
    const failed = await vaultOf(server).write({ set: { glassfolio_a: 'lost' } });
    fs.chmodSync(server.dataDir, 0o700);
    expect(failed.status).toBe(500);
    expect(failed.text).not.toContain(server.dataDir);
    expect(await vaultOf(server).read()).toMatchObject({ revision: 1, records: { glassfolio_a: 'kept' } });
    expect((await vaultOf(server).write({ set: { glassfolio_a: 'next' } })).json().revision).toBe(2);
  });
});

describe('demo start', () => {
  it.each([['1', true], ['0', false], ['', false]])('GLASSFOLIO_DEMO=%j tells the page %j', async (value, demo) => {
    const server = await startServer({ env: { GLASSFOLIO_DEMO: value } });
    expect((await server.request('/api/local-vault/config', { headers: APP_HEADERS })).json()).toEqual({ demo });
    expect((await server.request('/api/local-vault/config', { method: 'POST', headers: APP_HEADERS })).status).toBe(405);
  });
});
