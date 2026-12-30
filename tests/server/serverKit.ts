/**
 * Starts the local server under test as a real process and talks to it over HTTP (TGLA-459).
 *
 * `GLASSFOLIO_SERVER` names the program: a `.mjs` script run by Node, or a binary. The suite only knows what a
 * client or the operator can see (answers, environment variables, files of the data folder, exit codes), so it
 * describes any implementation of the server.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, onTestFinished } from 'vitest';

const DEFAULT_SERVER = 'server/docker-server.mjs';
const READY_TIMEOUT_MS = 10_000;

export interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
  /** The body read as JSON; the tests check its shape themselves. */
  json: () => any;
}

export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** An object is sent as JSON, with its content type. */
  body?: string | Buffer | object;
}

export interface RunningServer {
  port: number;
  /** Origin of the page the server serves. */
  origin: string;
  dataDir: string;
  staticDir: string;
  output: () => string;
  request: (path: string, options?: RequestOptions) => Promise<Answer>;
  /** Sends the signal and resolves with the exit code. */
  stop: (signal?: NodeJS.Signals) => Promise<number | null>;
}

interface StartOptions {
  env?: Record<string, string>;
  dataDir?: string;
  staticDir?: string;
}

const cleanups: Array<() => Promise<void> | void> = [];
afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Runs at the end of the current test, or of the file when called from a `beforeAll`. */
const atTheEnd = (cleanup: () => Promise<void> | void): void => {
  try {
    onTestFinished(cleanup);
  } catch {
    cleanups.push(cleanup);
  }
};

export const temporaryFolder = (label: string): string => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `gf-server-${label}-`));
  atTheEnd(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};

export const SHELL = '<!doctype html><title>GlassFolio</title><div id="root"></div>';

/** A small build of the app: a shell, hashed assets, other files, a folder with its own index. */
export const staticFolder = (): string => {
  const folder = temporaryFolder('static');
  const files: Record<string, string> = {
    'index.html': SHELL,
    'assets/app-4f9c2b.js': 'console.log("app");',
    'assets/app-4f9c2b.css': ':root{--bg-canvas:#fff}',
    'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'manifest.json': '{"name":"GlassFolio"}',
    'icon.png': 'png',
    'data.bin': 'binary',
    '.well-known/security.txt': 'Contact: mailto:security@example.test\n',
    'guide/index.html': '<!doctype html><title>Guide</title>',
  };
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return folder;
};

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const program = (): { command: string; args: string[] } => {
  const server = path.resolve(process.cwd(), process.env.GLASSFOLIO_SERVER || DEFAULT_SERVER);
  return server.endsWith('.mjs') ? { command: process.execPath, args: [server] } : { command: server, args: [] };
};

interface Launched {
  child: ChildProcess;
  output: () => string;
  exited: Promise<number | null>;
}

/** Only the variables a test names, plus what the system needs to start a program. */
const launch = (env: Record<string, string>): Launched => {
  const { command, args } = program();
  const child = spawn(command, args, {
    env: { PATH: process.env.PATH ?? '', TMPDIR: os.tmpdir(), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk) => (output += chunk));
  child.stderr?.on('data', (chunk) => (output += chunk));
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => resolve(code));
    child.once('error', () => resolve(null));
  });
  return { child, output: () => output, exited };
};

export const sendRequest = (port: number, target: string, options: RequestOptions = {}): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const isObject = typeof options.body === 'object' && !Buffer.isBuffer(options.body);
    const payload = isObject ? JSON.stringify(options.body) : (options.body as string | Buffer | undefined);
    const headers: Record<string, string> = { ...(isObject ? { 'Content-Type': 'application/json' } : {}), ...options.headers };
    if (payload !== undefined) headers['Content-Length'] = String(Buffer.byteLength(payload));
    const request = http.request({ host: '127.0.0.1', port, method: options.method ?? 'GET', path: target, headers, agent: false }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        const body = Buffer.concat(chunks);
        const text = body.toString('utf8');
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body, text, json: () => JSON.parse(text) });
      });
    });
    request.on('error', reject);
    request.end(payload);
  });

/** Sends these bytes as they are: requests that no HTTP client would write. */
export const rawExchange = (port: number, text: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
    let answer = '';
    socket.on('data', (chunk) => (answer += chunk));
    socket.on('error', reject);
    socket.on('close', () => resolve(answer));
    socket.setTimeout(3000, () => socket.destroy());
  });

const waitUntilReady = async (port: number, server: Launched): Promise<boolean> => {
  let alive = true;
  void server.exited.then(() => (alive = false));
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (alive && Date.now() < deadline) {
    const answer = await sendRequest(port, '/health').catch(() => null);
    if (answer) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
};

export async function startServer(options: StartOptions = {}): Promise<RunningServer> {
  const dataDir = options.dataDir ?? temporaryFolder('data');
  const staticDir = options.staticDir ?? staticFolder();
  // Another process may take the port between the probe and the start: try again with a new one
  for (let attempt = 1; ; attempt += 1) {
    const port = await freePort();
    const server = launch({ HOST: '127.0.0.1', PORT: String(port), DATA_DIR: dataDir, STATIC_DIR: staticDir, ...options.env });
    if (await waitUntilReady(port, server)) {
      const stop = async (signal: NodeJS.Signals = 'SIGTERM'): Promise<number | null> => {
        if (server.child.exitCode === null) server.child.kill(signal);
        return server.exited;
      };
      atTheEnd(async () => {
        await stop('SIGKILL');
      });
      return {
        port,
        origin: `http://localhost:${port}`,
        dataDir,
        staticDir,
        output: server.output,
        request: (target, init) => sendRequest(port, target, init),
        stop,
      };
    }
    server.child.kill('SIGKILL');
    await server.exited;
    if (attempt === 3) throw new Error(`The server did not start:\n${server.output()}`);
  }
}

/** For a server that must refuse to start: its exit code and what it printed. */
export async function runToExit(env: Record<string, string>, timeoutMs = 5000): Promise<{ code: number | null; output: string }> {
  const server = launch({ HOST: '127.0.0.1', PORT: String(await freePort()), DATA_DIR: temporaryFolder('data'), STATIC_DIR: staticFolder(), ...env });
  const timer = setTimeout(() => server.child.kill('SIGKILL'), timeoutMs);
  const code = await server.exited;
  clearTimeout(timer);
  return { code, output: server.output() };
}

/** What the app sends with every call to its own server. */
export const APP_HEADERS = { 'X-GlassFolio-Local': '1' };

export interface VaultClient {
  read: () => Promise<any>;
  write: (batch: unknown, headers?: Record<string, string>) => Promise<Answer>;
  profiles: (action: unknown, headers?: Record<string, string>) => Promise<Answer>;
}

export const vaultOf = (server: RunningServer): VaultClient => {
  const post = (target: string, body: unknown, headers: Record<string, string>): Promise<Answer> =>
    server.request(target, { method: 'POST', headers: { 'Content-Type': 'application/json', ...APP_HEADERS, ...headers }, body: JSON.stringify(body) });
  return {
    read: async () => (await server.request('/api/local-vault', { headers: APP_HEADERS })).json(),
    write: (batch, headers = {}) => post('/api/local-vault/batch', batch, headers),
    profiles: (action, headers = {}) => post('/api/local-vault/profiles', action, headers),
  };
};
