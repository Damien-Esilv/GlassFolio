/**
 * The outside world, on this machine: an HTTPS proxy that answers in place of the real providers (TGLA-459).
 *
 * The server under test is told to go through it with the variables every HTTP client knows (`HTTPS_PROXY` and an
 * extra certificate authority), so it keeps its real addresses, its real TLS checks and has no switch for tests.
 * The certificates are made at each run by `openssl` and never leave the temporary folder.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { afterAll } from 'vitest';
import { temporaryFolder } from './serverKit';

export interface SeenRequest {
  host: string;
  method: string;
  /** Path and query, as received. */
  target: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface FakeAnswer {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

/** `hang` never answers; `cut` closes the connection. */
export type FakeProvider = (request: SeenRequest) => FakeAnswer | 'hang' | 'cut';

export interface FakeInternet {
  /** Variables that send a server's outside calls here. */
  env: Record<string, string>;
  seen: SeenRequest[];
  /** Changes what the providers answer from now on. */
  answerWith: (provider: FakeProvider) => void;
}

const PROVIDER_HOSTS = ['query1.finance.yahoo.com', 'api.snaptrade.com', 'api.openfigi.com', 'api.mainnet-beta.solana.com'];

const makeCertificates = (folder: string): { ca: string; key: Buffer; cert: Buffer } => {
  const openssl = (...args: string[]): void => {
    execFileSync('openssl', args, { cwd: folder, stdio: 'pipe' });
  };
  const newKey = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
  openssl('req', '-x509', ...newKey, '-days', '2', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=GlassFolio test authority', '-addext', 'basicConstraints=critical,CA:TRUE');
  fs.writeFileSync(path.join(folder, 'leaf.cnf'), `subjectAltName=${PROVIDER_HOSTS.map((host) => `DNS:${host}`).join(',')}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
  openssl('req', ...newKey, '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=providers');
  openssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'leaf.cnf', '-out', 'leaf.pem');
  return { ca: path.join(folder, 'ca.pem'), key: fs.readFileSync(path.join(folder, 'leaf.key')), cert: fs.readFileSync(path.join(folder, 'leaf.pem')) };
};

const listen = (server: net.Server): Promise<number> =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)));

/** Call it in a `beforeAll`: it stops at the end of the file. */
export async function startFakeInternet(provider: FakeProvider = () => ({})): Promise<FakeInternet> {
  const { ca, key, cert } = makeCertificates(temporaryFolder('certificates'));
  const seen: SeenRequest[] = [];
  let answer = provider;

  const providers = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const request = { host: req.headers.host ?? '', method: req.method ?? '', target: req.url ?? '', headers: req.headers, body };
      seen.push(request);
      const reply = answer(request);
      if (reply === 'hang') return;
      if (reply === 'cut') return void req.socket.destroy();
      res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json', ...reply.headers });
      res.end(reply.body ?? '{}');
    });
  });
  const secured = tls.createServer({ key, cert }, (socket) => {
    socket.on('error', () => undefined);
    providers.emit('connection', socket);
  });
  const securedPort = await listen(secured);

  const proxy = http.createServer();
  const sockets = new Set<net.Socket>();
  proxy.on('connect', (_req, client: net.Socket, head: Buffer) => {
    const upstream = net.connect(securedPort, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection established\r\n\r\n');
      upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => sockets.delete(socket));
    }
  });
  const proxyPort = await listen(proxy);

  afterAll(() => {
    for (const socket of sockets) socket.destroy();
    proxy.close();
    secured.close();
  });

  const address = `http://127.0.0.1:${proxyPort}`;
  return {
    env: {
      HTTPS_PROXY: address,
      // The extra authority, by the name each implementation knows
      SSL_CERT_FILE: ca,
      NODE_EXTRA_CA_CERTS: ca,
      NODE_USE_ENV_PROXY: '1',
    },
    seen,
    answerWith: (next) => {
      answer = next;
    },
  };
}
