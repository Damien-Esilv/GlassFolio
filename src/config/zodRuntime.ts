import { z } from 'zod';

/**
 * zod, set up for the app: the only module that imports it, so it comes with the code that checks data and is always
 * ready (tests/unit/config/zodRuntime.test.ts).
 *
 * zod 4 probes `new Function("")` once to decide whether it can JIT-compile schemas. Under our CSP
 * (no `unsafe-eval`, Trusted Types) the probe is blocked: harmless, but it logs a console error and
 * a `securitypolicyviolation` report in production. Declaring `jitless` skips the probe and uses the
 * interpreter, which is all we need.
 */
z.config({ jitless: true });

export { z };
