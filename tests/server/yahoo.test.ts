/** Market prices: two read-only Yahoo addresses, and never a proxy to anything else. */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeInternet, type FakeInternet } from './fakeInternet';
import { startServer, type RunningServer } from './serverKit';

const CHART = '/yf/v8/finance/chart/BTC-USD?range=1d&interval=1d';

let internet: FakeInternet;
let server: RunningServer;
beforeAll(async () => {
  internet = await startFakeInternet();
  server = await startServer({ env: internet.env });
});
beforeEach(() => {
  internet.seen.length = 0;
  internet.answerWith(() => ({ body: '{"chart":{}}' }));
});

describe('market data proxy', () => {
  it.each([
    [CHART, '/v8/finance/chart/BTC-USD?range=1d&interval=1d'],
    ['/yf/v8/finance/chart/%5EFCHI?range=5y', '/v8/finance/chart/%5EFCHI?range=5y'],
    ['/yf/v8/finance/chart/EURUSD=X', '/v8/finance/chart/EURUSD=X'],
    ['/yf/v1/finance/search?q=air%20liquide&quotesCount=8', '/v1/finance/search?q=air%20liquide&quotesCount=8'],
  ])('%s asks Yahoo and gives its answer', async (target, asked) => {
    const answer = await server.request(target, { headers: { Cookie: 'private=1', Authorization: 'Bearer private' } });
    expect(answer.status).toBe(200);
    expect(answer.text).toBe('{"chart":{}}');
    expect(answer.headers['content-type']).toContain('application/json');
    expect(answer.headers['cache-control']).toBe('private, max-age=30');
    expect(internet.seen).toHaveLength(1);
    const [seen] = internet.seen;
    expect([seen.host, seen.method, seen.target]).toEqual(['query1.finance.yahoo.com', 'GET', asked]);
    expect(seen.headers['user-agent']).toBe('Mozilla/5.0 (compatible; GlassFolio self-hosted)');
    expect(seen.headers).not.toHaveProperty('cookie');
    expect(seen.headers).not.toHaveProperty('authorization');
  });

  it('passes on a refusal of Yahoo as it is', async () => {
    internet.answerWith(() => ({ status: 429, headers: { 'Content-Type': 'text/plain' }, body: 'Too Many Requests' }));
    const answer = await server.request(CHART);
    expect([answer.status, answer.text, answer.headers['content-type']]).toEqual([429, 'Too Many Requests', 'text/plain']);
  });

  it('gives a compressed answer in clear, or says how it is compressed', async () => {
    const { gzipSync } = await import('node:zlib');
    internet.answerWith(() => ({ headers: { 'Content-Encoding': 'gzip' }, body: gzipSync('{"chart":{"gzip":true}}') }));
    const answer = await server.request(CHART);
    expect(answer.headers).not.toHaveProperty('content-encoding');
    expect(answer.text).toBe('{"chart":{"gzip":true}}');
  });

  it('says that the provider cannot be reached', async () => {
    internet.answerWith(() => 'cut');
    const answer = await server.request(CHART);
    expect(answer.status).toBe(502);
    expect(answer.json()).toEqual({ error: 'Market data provider unreachable' });
  });

  it.each([
    '/yf',
    '/yf/',
    '/yf/v7/finance/quote?symbols=AAPL',
    '/yf/v8/finance/chart/',
    '/yf/v8/finance/chart/AAPL/extra',
    '/yf/v8/finance/chart/../../v7/finance/quote',
    '/yf/v8/finance/chart/%2e%2e/%2e%2e/v7/finance/quote',
    `/yf/v8/finance/chart/${'A'.repeat(65)}`,
    `/yf/v1/finance/search?q=${'a'.repeat(600)}`,
  ])('refuses %s without asking anyone', async (target) => {
    expect((await server.request(target)).status).toBe(404);
    expect(internet.seen).toEqual([]);
  });

  it('only reads', async () => {
    const answer = await server.request('/yf/v1/finance/search', { method: 'POST', body: '{}' });
    expect([answer.status, answer.headers.allow]).toEqual([405, 'GET']);
    expect(internet.seen).toEqual([]);
  });

  it('gives up after ten seconds', async () => {
    internet.answerWith(() => 'hang');
    const before = Date.now();
    expect((await server.request(CHART)).status).toBe(502);
    expect(Date.now() - before).toBeGreaterThan(9_000);
    expect(Date.now() - before).toBeLessThan(13_000);
  });
});
