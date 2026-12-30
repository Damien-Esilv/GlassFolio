/** The browser protections travel with every answer, whoever gives it. */
import { beforeAll, describe, expect, it } from 'vitest';
import { buildSecurityHeaders } from '../../server/securityHeaders.mjs';
import { APP_HEADERS, startServer, type Answer, type RunningServer } from './serverKit';

const lowerCased = (headers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

const directive = (answer: Answer, name: string): string =>
  String(answer.headers['content-security-policy']).split('; ').find((part) => part.startsWith(`${name} `)) ?? '';

let server: RunningServer;
beforeAll(async () => {
  server = await startServer();
});

describe('security headers', () => {
  it.each<[string, number, string, { method?: string; headers?: Record<string, string> }?]>([
    ['a page', 200, '/'],
    ['a file', 200, '/assets/app-4f9c2b.js'],
    ['a missing file', 404, '/assets/none.js'],
    ['a refused method', 405, '/', { method: 'POST' }],
    ['the health check', 200, '/health'],
    ['the vault', 200, '/api/local-vault', { headers: APP_HEADERS }],
    ['a refused vault call', 403, '/api/local-vault'],
    ['an unknown vault address', 404, '/api/local-vault/none', { headers: APP_HEADERS }],
    ['the market data proxy', 404, '/yf/none'],
    ['the provider relay', 403, '/api/connector-relay', { method: 'POST' }],
    ['the bank bridge', 403, '/api/woob/status'],
    ['the AI bridge', 401, '/mcp', { method: 'POST' }],
  ])('come with %s (%i)', async (_name, status, target, options) => {
    const answer = await server.request(target, options);
    expect(answer.status).toBe(status);
    expect(answer.headers).toMatchObject(lowerCased(buildSecurityHeaders('local')));
  });

  it('let only the app itself run scripts, and nobody frame it', async () => {
    const page = await server.request('/');
    expect(directive(page, 'script-src')).toBe("script-src 'self'");
    expect(directive(page, 'frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive(page, 'require-trusted-types-for')).toBe("require-trusted-types-for 'script'");
    expect(page.headers['x-frame-options']).toBe('DENY');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
  });

  it('never ask for HTTPS: a self-hosted server may answer over plain HTTP', async () => {
    const { headers } = await server.request('/');
    expect(headers).toHaveProperty('content-security-policy');
    expect(headers).not.toHaveProperty('strict-transport-security');
  });
});

describe('extra addresses the page may call (CSP_CONNECT_SRC)', () => {
  it('adds the addresses of the operator and leaves out what is not one', async () => {
    const own = await startServer({ env: { CSP_CONNECT_SRC: "https://ollama.example.com, http://10.0.0.5:11434 wss://live.example.com 'unsafe-eval' javascript:alert(1) https://a.example;script-src" } });
    const allowed = directive(await own.request('/'), 'connect-src').split(' ');
    expect(allowed.slice(-3)).toEqual(['https://ollama.example.com', 'http://10.0.0.5:11434', 'wss://live.example.com']);
    expect(directive(await own.request('/'), 'script-src')).toBe("script-src 'self'");
  });
});
