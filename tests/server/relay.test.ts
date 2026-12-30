/** Broker and blockchain calls: only the listed requests leave the server, with nothing added. */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeInternet, type FakeInternet } from './fakeInternet';
import { APP_HEADERS, startServer, type Answer, type RunningServer } from './serverKit';

const RELAY = '/api/connector-relay';
const snaptrade = {
  provider: 'snaptrade',
  method: 'GET',
  path: '/accounts/all',
  query: 'clientId=GLASS-TEST&timestamp=1767225600',
  headers: { Signature: 'c2lnbmF0dXJl' },
};
const figiJobs = [{ idType: 'ID_ISIN', idValue: 'IE00B4L5Y983' }];
const openfigi = { provider: 'openfigi', method: 'POST', path: '/v3/mapping', body: figiJobs };
const solanaCall = { jsonrpc: '2.0', id: 1, method: 'getBalance', params: ['So1anaAddre55'] };
const solana = { provider: 'solana', method: 'POST', path: '/', body: solanaCall };

let internet: FakeInternet;
let server: RunningServer;
beforeAll(async () => {
  internet = await startFakeInternet();
  server = await startServer({ env: internet.env });
});
beforeEach(() => {
  internet.seen.length = 0;
  internet.answerWith(() => ({ body: '{"ok":true}' }));
});

const relay = (request: unknown, headers: Record<string, string> = {}): Promise<Answer> =>
  server.request(RELAY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...APP_HEADERS, ...headers },
    body: typeof request === 'string' ? request : JSON.stringify(request),
  });

describe('forwarded requests', () => {
  it('SnapTrade: the address and the signature, nothing that identifies the browser', async () => {
    const answer = await relay(snaptrade, { Cookie: 'private=1', Authorization: 'Bearer private' });
    expect([answer.status, answer.text]).toEqual([200, '{"ok":true}']);
    expect(answer.headers['cache-control']).toBe('no-store');
    const [seen] = internet.seen;
    expect([seen.host, seen.method, seen.target, seen.body]).toEqual(['api.snaptrade.com', 'GET', '/accounts/all?clientId=GLASS-TEST&timestamp=1767225600', '']);
    expect(seen.headers).toMatchObject({ signature: 'c2lnbmF0dXJl', accept: 'application/json', 'user-agent': 'GlassFolio-Relay/1.0' });
    for (const name of ['cookie', 'authorization', 'origin', 'referer', 'x-glassfolio-local', 'x-forwarded-for']) expect(seen.headers).not.toHaveProperty(name);
  });

  it.each([
    '/accounts',
    '/activities',
    '/authorizations',
    '/accounts/2f7dc9b3-5c33-4668/activities',
    '/accounts/2f7dc9b3-5c33-4668/positions/all',
    '/api/v1/accounts',
  ])('SnapTrade: %s', async (path) => {
    expect((await relay({ ...snaptrade, path })).status).toBe(200);
    expect(internet.seen[0].target).toBe(`${path}?${snaptrade.query}`);
  });

  it('OpenFIGI: the lookups and the key of the user', async () => {
    expect((await relay({ ...openfigi, headers: { 'X-OPENFIGI-APIKEY': 'user-key' } })).status).toBe(200);
    const [seen] = internet.seen;
    expect([seen.host, seen.method, seen.target]).toEqual(['api.openfigi.com', 'POST', '/v3/mapping']);
    expect(seen.headers).toMatchObject({ 'content-type': 'application/json', 'x-openfigi-apikey': 'user-key' });
    expect(JSON.parse(seen.body)).toEqual(figiJobs);
  });

  it.each(['getBalance', 'getTokenAccountsByOwner', 'getSignaturesForAddress', 'getTransaction'])('Solana: %s, alone or in a list', async (method) => {
    expect((await relay({ ...solana, body: { ...solanaCall, method } })).status).toBe(200);
    expect((await relay({ ...solana, body: Array.from({ length: 20 }, (_, id) => ({ ...solanaCall, method, id })) })).status).toBe(200);
    expect(internet.seen[0]).toMatchObject({ host: 'api.mainnet-beta.solana.com', target: '/' });
    expect(JSON.parse(internet.seen[0].body)).toEqual({ ...solanaCall, method });
    expect(JSON.parse(internet.seen[1].body)).toHaveLength(20);
  });

  it('Yahoo: the same two addresses as the market data proxy', async () => {
    expect((await relay({ provider: 'yahoo', method: 'get', path: '/v8/finance/chart/AAPL', query: 'range=1d' })).status).toBe(200);
    expect(internet.seen[0]).toMatchObject({ host: 'query1.finance.yahoo.com', method: 'GET', target: '/v8/finance/chart/AAPL?range=1d' });
  });
});

describe('refused requests', () => {
  it.each<[string, unknown, number]>([
    ['another provider', { ...snaptrade, provider: 'evil' }, 403],
    ['a provider named after the language', { ...snaptrade, provider: '__proto__' }, 403],
    ['another method', { ...snaptrade, method: 'POST' }, 403],
    ['no method', { ...snaptrade, method: undefined }, 403],
    ['an address that trades', { ...snaptrade, path: '/accounts/abc/trading/simple' }, 403],
    ['an address that signs in', { ...snaptrade, path: '/snapTrade/login' }, 403],
    ['an address that climbs', { ...snaptrade, path: '/api/v1/accounts/../trade' }, 403],
    ['an address of another host', { ...snaptrade, path: '//evil.example/api/v1/accounts' }, 403],
    ['an address with a line break', { ...snaptrade, path: '/accounts\n' }, 403],
    ['a cookie', { ...snaptrade, headers: { Cookie: 'a=b' } }, 403],
    ['a login', { ...snaptrade, headers: { Authorization: 'Bearer x' } }, 403],
    ['a header that hides another', { ...snaptrade, headers: { Signature: 'a\r\nX-Injected: 1' } }, 400],
    ['a header that is not text', { ...snaptrade, headers: { Signature: 1 } }, 400],
    ['a header that is too long', { ...snaptrade, headers: { Signature: 'a'.repeat(4097) } }, 400],
    ['a list of headers', { ...snaptrade, headers: ['Signature'] }, 400],
    ['a query with a fragment', { ...snaptrade, query: 'a=b#frag' }, 400],
    ['a query with a space', { ...snaptrade, query: 'a=b c' }, 400],
    ['a query that is too long', { ...snaptrade, query: 'a'.repeat(2049) }, 400],
    ['a body on a read', { ...snaptrade, body: { trade: true } }, 400],
    ['an OpenFIGI lookup with another field', { ...openfigi, body: [{ ...figiJobs[0], extra: 1 }] }, 400],
    ['an OpenFIGI lookup of another type', { ...openfigi, body: [{ idType: 'ID_OTHER', idValue: 'x' }] }, 400],
    ['no OpenFIGI lookup', { ...openfigi, body: [] }, 400],
    ['too many OpenFIGI lookups', { ...openfigi, body: Array.from({ length: 101 }, () => figiJobs[0]) }, 400],
    ['a Solana transfer', { ...solana, body: { ...solanaCall, method: 'sendTransaction' } }, 400],
    ['a Solana transfer hidden in a list', { ...solana, body: [solanaCall, { ...solanaCall, method: 'sendTransaction' }] }, 400],
    ['too many Solana calls', { ...solana, body: Array.from({ length: 21 }, () => solanaCall) }, 400],
    ['too many Solana parameters', { ...solana, body: { ...solanaCall, params: [1, 2, 3, 4] } }, 400],
    ['a list', [snaptrade], 400],
    ['nothing', null, 400],
  ])('%s', async (_name, request, status) => {
    const answer = await relay(request);
    expect(answer.status).toBe(status);
    expect(answer.json().error).toEqual(expect.any(String));
    expect(internet.seen).toEqual([]);
  });

  it.each<[string, Record<string, string>]>([
    ['without the header of the app', { 'X-GlassFolio-Local': '0' }],
    ['from another site', { 'Sec-Fetch-Site': 'cross-site' }],
    ['from another origin', { Origin: 'https://evil.example' }],
    ['through a domain name made to point here', { Host: 'evil.example' }],
  ])('a call %s', async (_name, headers) => {
    expect((await relay(snaptrade, headers)).status).toBe(403);
    expect(internet.seen).toEqual([]);
  });

  it('another method, another content type, text that is not JSON, a request over 64 KB', async () => {
    expect((await server.request(RELAY, { headers: APP_HEADERS })).status).toBe(405);
    expect((await relay(snaptrade, { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await relay('{oops')).status).toBe(400);
    const tooBig = await relay({ ...snaptrade, note: 'x'.repeat(65 * 1024) }).catch(() => null);
    expect(tooBig === null || tooBig.status === 413).toBe(true);
    expect((await server.request(`${RELAY}/more`, { headers: APP_HEADERS })).text).toContain('<div id="root">');
    expect(internet.seen).toEqual([]);
  });
});

describe('answers of the provider', () => {
  it('passes on a refusal, and a kind of content the app reads', async () => {
    internet.answerWith(() => ({ status: 401, headers: { 'Content-Type': 'application/xml; charset=utf-8' }, body: '<refused/>' }));
    const answer = await relay(snaptrade);
    expect([answer.status, answer.text, answer.headers['content-type']]).toEqual([401, '<refused/>', 'application/xml; charset=utf-8']);
  });

  it('never gives a page or a cookie to the browser', async () => {
    internet.answerWith(() => ({ headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'a=b' }, body: '<script>1</script>' }));
    const answer = await relay(snaptrade);
    expect(answer.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(answer.headers).not.toHaveProperty('set-cookie');
  });

  it('does not follow a redirect', async () => {
    internet.answerWith((request) => (request.target === '/elsewhere' ? { body: 'followed' } : { status: 302, headers: { Location: 'https://api.snaptrade.com/elsewhere' } }));
    const answer = await relay(snaptrade);
    expect([answer.status, answer.json().error]).toEqual([502, 'Provider redirect refused']);
    expect(internet.seen).toHaveLength(1);
  });

  it('stops at 5 MB', async () => {
    internet.answerWith(() => ({ body: Buffer.alloc(5 * 1024 * 1024, 'x') }));
    expect((await relay(snaptrade)).body).toHaveLength(5 * 1024 * 1024);
    internet.answerWith(() => ({ body: Buffer.alloc(5 * 1024 * 1024 + 1, 'x') }));
    expect((await relay(snaptrade)).status).toBe(502);
  });

  it('says that the provider cannot be reached, without details, and gives up after ten seconds', async () => {
    internet.answerWith(() => 'cut');
    expect((await relay(snaptrade)).json()).toEqual({ error: 'Provider unreachable' });
    internet.answerWith(() => 'hang');
    const before = Date.now();
    expect((await relay(snaptrade)).status).toBe(502);
    expect(Date.now() - before).toBeGreaterThan(9_000);
    expect(server.output()).not.toContain('GLASS-TEST');
  });
});
