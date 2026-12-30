/** How the server starts, reports its health and stops: what Docker, the desktop app and the user rely on. */
import fs from 'node:fs';
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { rawExchange, runToExit, sendRequest, SHELL, startServer, temporaryFolder, vaultOf } from './serverKit';

const MCP_TOKEN = 'a'.repeat(32);

describe('health', () => {
  it.each(['/health', '/api/health'])('%s says that the server runs and that it can save', async (target) => {
    const server = await startServer();
    const answer = await server.request(target);
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toContain('application/json');
    const { uptime, ...health } = answer.json();
    expect(uptime).toBeGreaterThan(0);
    expect(health).toEqual({ status: 'healthy', persistence: { records: 0, revision: 0, writable: true, activeVaultId: 'default', profilesCount: 1 } });
  });

  it('says "degraded" when the data folder cannot be written, and keeps answering', async () => {
    const dataDir = temporaryFolder('read-only');
    fs.chmodSync(dataDir, 0o500);
    const server = await startServer({ dataDir });
    const health = await server.request('/health');
    expect(health.status).toBe(503);
    expect(health.json()).toMatchObject({ status: 'degraded', persistence: { writable: false } });
    expect((await vaultOf(server).read()).records).toEqual({});
    expect((await vaultOf(server).write({ set: { glassfolio_a: '1' } })).status).toBe(500);
    fs.chmodSync(dataDir, 0o700);
  });
});

describe('refusing to start', () => {
  it('when it is published beyond this machine without an access token', async () => {
    const { code, output } = await runToExit({ PUBLISHED_BIND: '0.0.0.0' });
    expect(code).toBe(1);
    expect(output).toContain('Refusing to start');
    expect(output).toContain('GLASSFOLIO_ACCESS_TOKEN');
  });

  it('when the access token is too short to protect anything', async () => {
    const { code, output } = await runToExit({ ACCESS_TOKEN: 'x'.repeat(15) });
    expect(code).toBe(1);
    expect(output).toContain('at least 16 characters');
  });

  it('when its port is taken', async () => {
    const other = await startServer();
    const { code } = await runToExit({ PORT: String(other.port) });
    expect(code).toBe(1);
  });

  it.each(['127.0.0.1', 'localhost', ' ::1 ', '[::1]'])('but not on the loopback address %j', async (bind) => {
    const server = await startServer({ env: { PUBLISHED_BIND: bind } });
    expect((await server.request('/')).text).toBe(SHELL);
  });

  it('nor when a long enough token protects the exposed port', async () => {
    const server = await startServer({ env: { PUBLISHED_BIND: '0.0.0.0', ACCESS_TOKEN: 'x'.repeat(16) } });
    expect((await server.request('/')).status).toBe(401);
  });
});

describe('stopping', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)('%s ends it at once, with what was saved on disk', async (signal) => {
    const server = await startServer();
    await vaultOf(server).write({ set: { glassfolio_a: 'kept' } });
    const before = Date.now();
    expect(await server.stop(signal)).toBe(0);
    expect(Date.now() - before).toBeLessThan(2000);
    const again = await startServer({ dataDir: server.dataDir });
    expect((await vaultOf(again).read()).records).toEqual({ glassfolio_a: 'kept' });
  });

  it('does not wait for a browser tab that keeps its event stream open', async () => {
    const dataDir = temporaryFolder('data');
    fs.writeFileSync(`${dataDir}/mcp-token`, MCP_TOKEN);
    const server = await startServer({ dataDir });
    const stream = http.get({ host: '127.0.0.1', port: server.port, path: '/mcp/bridge/events', headers: { 'X-GlassFolio-Token': MCP_TOKEN } });
    stream.on('error', () => undefined);
    await new Promise<void>((resolve) => stream.once('response', (response) => response.once('data', () => resolve())));
    const before = Date.now();
    expect(await server.stop()).toBe(0);
    expect(Date.now() - before).toBeLessThan(5000);
  });
});

describe('a request it cannot read', () => {
  it('is refused without taking the server down', async () => {
    const server = await startServer();
    expect(await rawExchange(server.port, 'GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n')).toMatch(/^HTTP\/1\.1 400 /);
    expect(await rawExchange(server.port, 'not http at all\r\n\r\n')).toMatch(/^HTTP\/1\.1 400 /);
    expect((await sendRequest(server.port, '/health')).status).toBe(200);
  });
});
