/** Optional login of a server opened to the network: nothing but the health check answers without it. */
import { beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADERS, SHELL, startServer, type RunningServer } from './serverKit';

const TOKEN = 'correct:horse:battery';
const basic = (user: string, password: string): Record<string, string> => ({ Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` });

let server: RunningServer;
beforeAll(async () => {
  server = await startServer({ env: { ACCESS_TOKEN: TOKEN } });
});

describe('access token', () => {
  it.each([
    ['/', 'GET'],
    ['/assets/app-4f9c2b.js', 'GET'],
    ['/api/local-vault', 'GET'],
    ['/api/local-vault/batch', 'POST'],
    ['/yf/v1/finance/search', 'GET'],
    ['/api/connector-relay', 'POST'],
    ['/api/woob/status', 'GET'],
    ['/mcp', 'POST'],
    ['/mcp/bridge/config', 'GET'],
  ])('%s asks who is there', async (target, method) => {
    const answer = await server.request(target, { method, headers: APP_HEADERS });
    expect(answer.status).toBe(401);
    expect(answer.headers['www-authenticate']).toBe('Basic realm="GlassFolio", charset="UTF-8"');
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  it('leaves the health check open for the container', async () => {
    expect((await server.request('/health')).json().status).toBe('healthy');
  });

  it('opens with the right name and password, even one that holds colons', async () => {
    expect((await server.request('/', { headers: basic('glassfolio', TOKEN) })).text).toBe(SHELL);
    const vault = await server.request('/api/local-vault', { headers: { ...APP_HEADERS, ...basic('glassfolio', TOKEN) } });
    expect(vault.json().records).toEqual({});
  });

  it.each([
    ['a wrong password', basic('glassfolio', 'wrong')],
    ['another name', basic('admin', TOKEN)],
    ['an accented password', basic('glassfolio', 'éé')],
  ])('refuses %s, slowly', async (_name, headers) => {
    const before = Date.now();
    expect((await server.request('/', { headers })).status).toBe(401);
    expect(Date.now() - before).toBeGreaterThanOrEqual(700);
  });

  it.each([['Bearer x'], ['Basic'], ['Basic %%%'], [`Basic ${Buffer.from('no-separator').toString('base64')}`]])('refuses the header %j', async (authorization) => {
    expect((await server.request('/', { headers: { Authorization: authorization } })).status).toBe(401);
  });
});
