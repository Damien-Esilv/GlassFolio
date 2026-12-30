/** French banks: the worker gets the request of the app and nothing else, and its troubles stay its own. */
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { APP_HEADERS, startServer, temporaryFolder, type Answer, type RunningServer } from './serverKit';

const FAKE_PYTHON = path.join(process.cwd(), 'tests/server/fixtures/fakePython.mjs');
const LOGIN = { key: 'conn-1', module: 'boursorama', credentials: { login: '1', password: 'p"\n\\é😀' } };

const bank = (server: RunningServer, route: string, body: unknown, headers: Record<string, string> = {}): Promise<Answer> =>
  server.request(`/api/woob/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...APP_HEADERS, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const status = async (server: RunningServer): Promise<any> => (await server.request('/api/woob/status', { headers: APP_HEADERS })).json();

interface Start { pid: number; args: string[]; env: Record<string, string> }
const starts = (server: RunningServer): Start[] => {
  const log = path.join(server.dataDir, 'woob', 'started.log');
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
};
const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('a worker started by the server (desktop app, development)', () => {
  let server: RunningServer;
  beforeEach(async () => {
    server = await startServer({
      env: { GLASSFOLIO_WOOB_PYTHON: FAKE_PYTHON, GLASSFOLIO_WOOB_MODULES: '/modules', GLASSFOLIO_MCP_BRIDGE: 'off', PUBLISHED_SECRET: 'server-secret', GLASSFOLIO_ACCESS_TOKEN: 'server-secret' },
    });
  });

  it('starts at the first request only, with its own folder and none of the server secrets', async () => {
    expect(starts(server)).toEqual([]);
    expect(await status(server)).toEqual({ available: true, worker: 'fake', banks: ['boursorama'] });
    await bank(server, 'holdings', { key: 'conn-1' });
    const [started, ...others] = starts(server);
    expect(others).toEqual([]);
    expect(started.args).toEqual(['-I', '-B', '-m', 'glassfolio_woob', 'worker']);
    expect(started.env).toMatchObject({ GLASSFOLIO_WOOB_MODULES: '/modules', GLASSFOLIO_WOOB_DATA: path.join(server.dataDir, 'woob'), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' });
    for (const name of ['PUBLISHED_SECRET', 'GLASSFOLIO_ACCESS_TOKEN', 'DATA_DIR', 'GLASSFOLIO_WOOB_PYTHON']) expect(started.env).not.toHaveProperty(name);
    expect(fs.statSync(path.join(server.dataDir, 'woob')).mode & 0o777).toBe(0o700);
  });

  it.each([
    ['login', 'login'],
    ['login/answer', 'answer'],
    ['accounts', 'accounts'],
    ['holdings', 'holdings'],
    ['forget', 'forget'],
    ['modules', 'modules'],
    ['modules/set', 'set_modules'],
    ['modules/update', 'update_modules'],
  ])('/api/woob/%s passes the request on, unchanged', async (route, command) => {
    const answer = await bank(server, route, LOGIN);
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.json()).toEqual({ ok: true, result: { cmd: command, echo: LOGIN } });
  });

  it('passes the refusal of a bank on', async () => {
    expect((await bank(server, 'holdings', { key: 'reauth' })).json()).toEqual({ ok: false, error: { code: 'reauth_required', message: '' } });
  });

  it('survives a crash of the worker: that request fails, the next one starts a new worker', async () => {
    expect((await bank(server, 'holdings', { key: 'crash' })).json()).toEqual({ ok: false, error: { code: 'companion_unavailable', message: '' } });
    expect((await bank(server, 'holdings', { key: 'conn-1' })).json().ok).toBe(true);
    expect(starts(server)).toHaveLength(2);
  });

  it('is not held up by a bank that never answers', async () => {
    void bank(server, 'holdings', { key: 'slow' }).catch(() => undefined);
    expect((await bank(server, 'accounts', { key: 'conn-1' })).json().ok).toBe(true);
    expect(starts(server)).toHaveLength(1);
  });

  it('writes nothing about the bank in its log, and leaves no worker behind', async () => {
    await bank(server, 'login', LOGIN);
    const [{ pid }] = starts(server);
    expect(isRunning(pid)).toBe(true);
    expect(await server.stop()).toBe(0);
    await expect.poll(() => isRunning(pid), { timeout: 5000 }).toBe(false);
    for (const secret of ['PRIVATE PAGE', 'boursorama', 'password']) expect(server.output()).not.toContain(secret);
  });
});

describe('who may call, and how', () => {
  let server: RunningServer;
  beforeAll(async () => {
    server = await startServer({ env: { GLASSFOLIO_WOOB_PYTHON: FAKE_PYTHON } });
  });
  afterAll(() => expect(starts(server)).toEqual([]));

  it.each<[string, Record<string, string>]>([
    ['without the header of the app', { 'X-GlassFolio-Local': '0' }],
    ['from another site', { 'Sec-Fetch-Site': 'cross-site' }],
    ['from another origin', { Origin: 'https://evil.example' }],
    ['through a domain name made to point here', { Host: 'evil.example' }],
  ])('refuses a call %s', async (_name, headers) => {
    const answer = await bank(server, 'holdings', { key: 'k' }, headers);
    expect([answer.status, answer.json().error.code]).toEqual([403, 'forbidden']);
    expect((await server.request('/api/woob/status', { headers: { ...APP_HEADERS, ...headers } })).status).toBe(403);
  });

  it('refuses another method, an unknown address, a request that is not an object or is over 64 KB', async () => {
    const get = await server.request('/api/woob/holdings', { headers: APP_HEADERS });
    expect([get.status, get.json().error.code]).toEqual([405, 'method_not_allowed']);
    expect((await bank(server, 'status', {})).status).toBe(405);
    const unknown = await bank(server, 'rm', {});
    expect([unknown.status, unknown.json().error.code]).toEqual([404, 'not_found']);
    const text = await bank(server, 'holdings', 'x', { 'Content-Type': 'text/plain' });
    expect([text.status, text.json().error.code]).toEqual([415, 'invalid_request']);
    for (const body of ['{oops', '[]', '"x"', 'null']) expect((await bank(server, 'holdings', body)).status).toBe(400);
    const tooBig = await bank(server, 'holdings', { key: 'x'.repeat(65 * 1024) }).catch(() => null);
    expect(tooBig === null || tooBig.status === 413).toBe(true);
  });
});

describe('without a worker', () => {
  it('says so, and the app works without the banks', async () => {
    const server = await startServer({ env: { GLASSFOLIO_WOOB_PYTHON: path.join(temporaryFolder('none'), 'python3') } });
    expect(await status(server)).toEqual({ available: false });
    const answer = await bank(server, 'holdings', { key: 'k' });
    expect([answer.status, answer.json()]).toEqual([503, { ok: false, error: { code: 'companion_unavailable', message: '' } }]);
  });

  it('that cannot start: the same answer, and the server goes on', async () => {
    const python = path.join(temporaryFolder('broken'), 'python3');
    fs.writeFileSync(python, 'not a program', { mode: 0o644 });
    const server = await startServer({ env: { GLASSFOLIO_WOOB_PYTHON: python } });
    expect(await status(server)).toEqual({ available: false });
    expect((await bank(server, 'holdings', { key: 'k' })).json().error.code).toBe('companion_unavailable');
    expect((await server.request('/health')).status).toBe(200);
  });
});

describe('a worker in its own container (Docker)', () => {
  interface Call { path: string; authorization: string | undefined; message: any }
  let calls: Call[];
  let accepted: string;
  let address: string;
  let container: http.Server;
  beforeAll(async () => {
    container = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const message = JSON.parse(body);
        calls.push({ path: req.url ?? '', authorization: req.headers.authorization, message });
        if (req.headers.authorization !== `Bearer ${accepted}`) return void res.writeHead(401).end();
        if (message.params.key === 'moved') return void res.writeHead(307, { Location: '/elsewhere' }).end();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return void res.end(JSON.stringify({ id: message.id, ok: true, result: { cmd: message.cmd, echo: message.params } }));
      });
    });
    await new Promise<void>((resolve) => container.listen(0, '127.0.0.1', resolve));
    address = `http://127.0.0.1:${(container.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    container.close();
  });
  beforeEach(() => {
    calls = [];
    accepted = 'shared-token';
  });

  it('receives the request with the shared token', async () => {
    const server = await startServer({ env: { GLASSFOLIO_WOOB_URL: `${address}/`, GLASSFOLIO_WOOB_TOKEN: 'shared-token' } });
    expect((await bank(server, 'login', LOGIN)).json()).toEqual({ ok: true, result: { cmd: 'login', echo: LOGIN } });
    expect(calls).toMatchObject([{ path: '/rpc', authorization: 'Bearer shared-token', message: { cmd: 'login', params: LOGIN } }]);
    expect(await status(server)).toMatchObject({ available: true, cmd: 'status' });
  });

  it('may write its token after the server started, and change it later', async () => {
    const tokenFile = path.join(temporaryFolder('token'), 'token');
    const server = await startServer({ env: { GLASSFOLIO_WOOB_URL: address, GLASSFOLIO_WOOB_TOKEN_FILE: tokenFile } });
    expect(await status(server)).toEqual({ available: false });
    expect(calls).toEqual([]);
    fs.writeFileSync(tokenFile, 'shared-token\n');
    expect((await status(server)).available).toBe(true);
    accepted = 'next-token';
    fs.writeFileSync(tokenFile, 'next-token\n');
    expect((await status(server)).available).toBe(false);
    expect((await status(server)).available).toBe(true);
  });

  it('is never followed elsewhere, and its absence is said', async () => {
    const server = await startServer({ env: { GLASSFOLIO_WOOB_URL: address, GLASSFOLIO_WOOB_TOKEN: 'shared-token' } });
    expect((await bank(server, 'holdings', { key: 'moved' })).json().error.code).toBe('companion_unavailable');
    expect(calls).toHaveLength(1);
    const alone = await startServer({ env: { GLASSFOLIO_WOOB_URL: 'http://127.0.0.1:9', GLASSFOLIO_WOOB_TOKEN: 'shared-token' } });
    expect((await bank(alone, 'holdings', { key: 'k' })).json().error.code).toBe('companion_unavailable');
  });
});
