/** AI clients (Claude Code, Codex, Cursor…): their calls reach the open tab, and only with the shared token. */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authHeaders, catalog, connectTab, rpc, TOKEN, TOKEN_HEADER, type FakeTab } from '../unit/mcp/mcpTestKit';
import { startServer, temporaryFolder, type RunningServer } from './serverKit';

const VERSION = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'mcp-server/package.json'), 'utf8')).version;
const PING = { jsonrpc: '2.0', id: 1, method: 'ping' };
const callOf = (id: number | string, name: string, args: unknown = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

const withToken = (): string => {
  const dataDir = temporaryFolder('mcp');
  fs.writeFileSync(path.join(dataDir, 'mcp-token'), `${TOKEN}\n`, { mode: 0o600 });
  return dataDir;
};

let server: RunningServer;
let base: string;
const tabs: FakeTab[] = [];
beforeEach(async () => {
  server = await startServer({ dataDir: withToken(), env: { ALLOWED_HOSTS: 'glassfolio.example' } });
  base = `http://127.0.0.1:${server.port}`;
});
afterEach(() => tabs.splice(0).forEach((tab) => tab.close()));

const openTab = async (): Promise<FakeTab> => {
  const tab = await connectTab(base);
  tabs.push(tab);
  return tab;
};
const bridgeStatus = async (): Promise<any> => (await server.request('/mcp/bridge/status', { headers: authHeaders })).json();
const mcp = (body: unknown, headers: Record<string, string> = {}) => server.request('/mcp', { method: 'POST', headers: { ...authHeaders, ...headers }, body: JSON.stringify(body) });

describe('the protocol', () => {
  it.each([
    ['2025-06-18', '2025-06-18'],
    ['2024-11-05', '2024-11-05'],
    ['1999-01-01', '2025-11-25'],
  ])('a client that speaks %s gets %s', async (asked, given) => {
    const { json } = await rpc(base, { jsonrpc: '2.0', id: 'a', method: 'initialize', params: { protocolVersion: asked } });
    expect(json).toMatchObject({ jsonrpc: '2.0', id: 'a', result: { protocolVersion: given, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'glassfolio', title: 'GlassFolio', version: VERSION } } });
    expect(json.result.instructions).toMatch(/unlocked their vault/);
  });

  it('lists every tool of the catalog', async () => {
    expect((await rpc(base, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json.result.tools).toEqual(catalog.tools);
    expect((await rpc(base, { jsonrpc: '2.0', id: 3, method: 'resources/list' })).json.result).toEqual({ resources: [] });
    expect((await rpc(base, { jsonrpc: '2.0', id: 4, method: 'prompts/list' })).json.result).toEqual({ prompts: [] });
  });

  it('answers a list of messages in order, and nothing to a notification', async () => {
    const notification = { jsonrpc: '2.0', method: 'notifications/initialized' };
    const list = await rpc(base, [PING, notification, { ...PING, id: 'two' }]);
    expect(list.json).toEqual([{ jsonrpc: '2.0', id: 1, result: {} }, { jsonrpc: '2.0', id: 'two', result: {} }]);
    for (const quiet of [notification, [notification], { jsonrpc: '2.0', id: null, method: 'ping' }]) {
      const answer = await rpc(base, quiet);
      expect([answer.status, answer.json]).toEqual([202, undefined]);
    }
  });

  it.each<[string, unknown, number, number]>([
    ['text that is not JSON', '{not json', 400, -32700],
    ['a message without its version', { id: 7, method: 'ping' }, 200, -32600],
    ['a message that is not an object', 3, 200, -32600],
    ['an unknown method', { jsonrpc: '2.0', id: 6, method: 'nope/nope' }, 200, -32601],
    ['an unknown tool', callOf(1, 'drop_database'), 200, -32602],
    ['arguments that are not an object', callOf(1, 'get_portfolio_summary', ['x']), 200, -32602],
  ])('refuses %s', async (_name, message, status, code) => {
    const answer = await rpc(base, message);
    expect([answer.status, answer.json.error.code]).toEqual([status, code]);
  });

  it('has no stream of its own, and ends a session without a word', async () => {
    const get = await server.request('/mcp', { headers: authHeaders });
    expect([get.status, get.headers.allow]).toEqual([405, 'POST, DELETE, OPTIONS']);
    expect((await server.request('/mcp', { method: 'DELETE', headers: authHeaders })).status).toBe(204);
  });
});

describe('who may call', () => {
  it.each([
    ['POST', '/mcp'],
    ['GET', '/mcp/bridge/events'],
    ['POST', '/mcp/bridge/result'],
    ['GET', '/mcp/bridge/status'],
    ['GET', '/mcp/other'],
  ])('%s %s wants the shared token', async (method, target) => {
    for (const headers of [{}, { [TOKEN_HEADER]: 'b'.repeat(32) }, { Authorization: 'Bearer wrong' }] as Array<Record<string, string>>) {
      const answer = await server.request(target, { method, headers });
      expect([answer.status, answer.headers['www-authenticate']]).toEqual([401, 'Bearer realm="GlassFolio MCP"']);
    }
  });

  it('takes the token in either header', async () => {
    expect((await server.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: PING })).status).toBe(200);
    expect((await server.request('/mcp', { method: 'POST', headers: { [TOKEN_HEADER]: TOKEN }, body: PING })).status).toBe(200);
    expect((await server.request('/mcp/other', { headers: authHeaders })).status).toBe(404);
  });

  it('refuses a domain name made to point here, except the ones the operator listed', async () => {
    expect((await mcp(PING, { Host: 'evil.example' })).status).toBe(403);
    expect((await mcp(PING, { Host: 'glassfolio.example' })).status).toBe(200);
  });

  it('refuses a page of another site, before and after its preflight', async () => {
    const preflight = (origin: string) =>
      server.request('/mcp/bridge/events', {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-glassfolio-token', 'Access-Control-Request-Private-Network': 'true' },
      });
    const own = `http://127.0.0.1:${server.port}`;
    const allowed = await preflight(own);
    expect(allowed.status).toBe(204);
    expect(allowed.headers).toMatchObject({ 'access-control-allow-origin': own, 'access-control-allow-headers': 'x-glassfolio-token', 'access-control-allow-private-network': 'true', vary: 'Origin' });
    const refused = await preflight('https://evil.example');
    expect(refused.status).toBe(403);
    expect(refused.headers).not.toHaveProperty('access-control-allow-origin');
    expect((await mcp(PING, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await mcp(PING, { Origin: 'null' })).status).toBe(403);
  });

  it('gives the token to the page of this server only', async () => {
    const config = (headers: Record<string, string>) => server.request('/mcp/bridge/config', { headers });
    expect((await config({ 'Sec-Fetch-Site': 'same-origin' })).json()).toEqual({ token: TOKEN, tools: catalog.tools.length, version: VERSION });
    expect((await config({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await config({ Origin: 'https://evil.example' })).status).toBe(403);
  });
});

describe('a call to the open tab', () => {
  it('says what to do when no tab is open', async () => {
    const { json } = await rpc(base, callOf(1, 'get_portfolio_summary'));
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toMatch(/not connected.*unlock/i);
    expect(await bridgeStatus()).toEqual({ connected: false, pending: 0, tools: catalog.tools.length, version: VERSION });
  });

  it('runs in the tab, which gives its result', async () => {
    const tab = await openTab();
    expect(await tab.next('hello')).toEqual({ version: VERSION, tools: catalog.tools.length });
    const pending = rpc(base, callOf(1, 'list_goals', { limit: 3, note: 'é\n"' }));
    const request = await tab.next('call');
    expect(request).toMatchObject({ name: 'list_goals', arguments: { limit: 3, note: 'é\n"' } });
    expect(await bridgeStatus()).toMatchObject({ connected: true, pending: 1 });
    expect(await tab.postResult({ id: request.id, ok: true, result: [{ title: 'Maison', amount: 1200000.5 }] })).toBe(204);
    const { json } = await pending;
    expect(json).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '[{"title":"Maison","amount":1200000.5}]' }], isError: false } });
    expect(await tab.postResult({ id: request.id, ok: true })).toBe(404);
  });

  it.each([
    ['a text as it is', { ok: true, result: 'done' }, 'done', false],
    ['nothing as null', { ok: true }, 'null', false],
    ['a refusal of the user as an error of the tool', { ok: false, error: 'The user declined this change in GlassFolio.' }, 'The user declined this change in GlassFolio.', true],
    ['a failure without a reason', { ok: 'yes' }, 'The tool failed.', true],
  ])('gives %s', async (_name, result, text, isError) => {
    const tab = await openTab();
    const pending = rpc(base, callOf(1, 'list_goals'));
    const request = await tab.next('call');
    await tab.postResult({ id: request.id, ...result });
    expect((await pending).json.result).toEqual({ content: [{ type: 'text', text }], isError });
  });

  it('fails at once when the tab closes', async () => {
    const tab = await openTab();
    const pending = rpc(base, callOf(1, 'list_goals'));
    await tab.next('call');
    tab.close();
    expect((await pending).json.result.content[0].text).toMatch(/tab disconnected/);
    await expect.poll(async () => (await bridgeStatus()).connected).toBe(false);
  });

  it('goes to the newest tab, and the older one is told', async () => {
    const first = await openTab();
    const second = await openTab();
    await first.next('replaced');
    const pending = rpc(base, callOf(1, 'list_goals'));
    const request = await second.next('call');
    await second.postResult({ id: request.id, ok: true, result: 'ok' });
    expect((await pending).json.result.content[0].text).toBe('ok');
    expect(await bridgeStatus()).toMatchObject({ connected: true });
  });

  it('waits for eight calls at most', async () => {
    const tab = await openTab();
    const waiting = Array.from({ length: 8 }, (_, index) => rpc(base, callOf(index, 'list_goals')));
    const requests = [];
    for (let index = 0; index < 8; index += 1) requests.push(await tab.next('call'));
    expect((await rpc(base, callOf(99, 'list_goals'))).json.result.content[0].text).toMatch(/Too many/);
    for (const request of requests) await tab.postResult({ id: request.id, ok: true, result: request.id });
    expect((await Promise.all(waiting)).map(({ json }) => json.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('refuses a result that is not JSON, or over 1 MB', async () => {
    expect((await server.request('/mcp/bridge/result', { method: 'POST', headers: authHeaders, body: '{oops' })).json()).toEqual({ error: 'invalid_body' });
    const tooBig = await mcp({ ...PING, note: 'x'.repeat(1024 * 1024) }).catch(() => null);
    expect(tooBig === null || tooBig.status === 413).toBe(true);
    expect((await mcp(PING)).status).toBe(200);
  });
});

describe('the shared token', () => {
  it('is made at the first start, kept, and readable by its owner only', async () => {
    const fresh = await startServer();
    const file = path.join(fresh.dataDir, 'mcp-token');
    const token = fs.readFileSync(file, 'utf8').trim();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    await fresh.stop();
    const again = await startServer({ dataDir: fresh.dataDir });
    expect((await again.request('/mcp/bridge/config')).json().token).toBe(token);
  });

  it('is made again when the file holds something too short to protect anything', async () => {
    const dataDir = temporaryFolder('short-token');
    fs.writeFileSync(path.join(dataDir, 'mcp-token'), 'short');
    const fresh = await startServer({ dataDir });
    expect((await fresh.request('/mcp/bridge/config')).json().token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is not made, and nothing answers, when the bridge is off', async () => {
    const off = await startServer({ env: { GLASSFOLIO_MCP_BRIDGE: ' OFF ' } });
    expect(fs.existsSync(path.join(off.dataDir, 'mcp-token'))).toBe(false);
    expect((await off.request('/mcp/bridge/config')).text).toContain('<div id="root">');
    expect((await off.request('/mcp', { method: 'POST', body: PING })).status).toBe(405);
  });
});
