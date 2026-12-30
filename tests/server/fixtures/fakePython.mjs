#!/usr/bin/env node
// Stands in for the Python that the desktop app ships: notes how it was started, then speaks the worker protocol.
import fs from 'node:fs';
import path from 'node:path';

const folder = process.env.GLASSFOLIO_WOOB_DATA;
fs.appendFileSync(path.join(folder, 'started.log'), `${JSON.stringify({ pid: process.pid, args: process.argv.slice(2), env: process.env })}\n`);
// A bank module may print a page: nothing of it may reach the server's log
process.stderr.write('PRIVATE PAGE OF THE BANK\n');
process.stdout.write('a line that is not an answer\n');
await import('../../fixtures/fakeWoobWorker.mjs');
