/** The app itself: its pages, its hashed files, and nothing outside its folder. */
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { rawExchange, SHELL, startServer, staticFolder, type RunningServer } from './serverKit';

let server: RunningServer;

beforeAll(async () => {
  const staticDir = staticFolder();
  // Next to the served folder, where a path that climbs out of it would land
  fs.writeFileSync(path.join(path.dirname(staticDir), 'gf-server-neighbour.txt'), 'NEIGHBOUR');
  server = await startServer({ staticDir });
});

describe('pages', () => {
  it.each(['/', '/portfolio', '/settings/security', '/portfolio?range=1y'])('%s opens the app, always the latest one', async (target) => {
    const answer = await server.request(target);
    expect(answer.status).toBe(200);
    expect(answer.text).toBe(SHELL);
    expect(answer.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('no-cache, must-revalidate');
  });

  it.each(['/guide', '/guide/'])('%s opens the page of that folder', async (target) => {
    expect((await server.request(target)).text).toContain('<title>Guide</title>');
  });
});

describe('files', () => {
  it.each([
    ['/assets/app-4f9c2b.js', 'application/javascript; charset=utf-8', 'console.log("app");'],
    ['/assets/app-4f9c2b.css', 'text/css; charset=utf-8', ':root{--bg-canvas:#fff}'],
  ])('%s is kept for good by the browser: its name changes with its content', async (target, type, content) => {
    const answer = await server.request(target);
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe(type);
    expect(answer.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(answer.text).toBe(content);
  });

  it.each([
    ['/favicon.svg', 'image/svg+xml'],
    ['/manifest.json', 'application/json; charset=utf-8'],
    ['/icon.png', 'image/png'],
    ['/.well-known/security.txt', 'text/plain; charset=utf-8'],
    ['/data.bin', 'application/octet-stream'],
  ])('%s is served as %s for an hour', async (target, type) => {
    const answer = await server.request(target);
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe(type);
    expect(answer.headers['cache-control']).toBe('public, max-age=3600');
  });

  it('a file of an older version is missing, not replaced by a page', async () => {
    const answer = await server.request('/assets/app-000000.js');
    expect(answer.status).toBe(404);
    expect(answer.headers['content-type']).toContain('text/plain');
    expect(answer.text).not.toContain('<');
  });

  it('HEAD gives the headers without the content', async () => {
    const answer = await server.request('/assets/app-4f9c2b.js', { method: 'HEAD' });
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe('application/javascript; charset=utf-8');
    expect(answer.body).toHaveLength(0);
  });

  it.each(['POST', 'PUT', 'DELETE'])('%s is refused on a page', async (method) => {
    expect((await server.request('/', { method })).status).toBe(405);
  });
});

describe('outside the served folder', () => {
  it.each([
    '/../gf-server-neighbour.txt',
    '/%2e%2e/gf-server-neighbour.txt',
    '/..%2fgf-server-neighbour.txt',
    '/%2e%2e%2fgf-server-neighbour.txt',
    '/assets/../../gf-server-neighbour.txt',
    '/assets/%2e%2e/%2e%2e/gf-server-neighbour.txt',
    '/..%5cgf-server-neighbour.txt',
    '/..\\gf-server-neighbour.txt',
    '//gf-server-neighbour.txt',
    '/....//gf-server-neighbour.txt',
  ])('%s reads nothing', async (target) => {
    const answer = await rawExchange(server.port, `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
    expect(answer).toMatch(/^HTTP\/1\.1 (200|400|404) /);
    expect(answer).not.toContain('NEIGHBOUR');
  });
});
