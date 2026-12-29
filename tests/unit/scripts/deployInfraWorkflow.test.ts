import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/deploy-infra-services.yml'), 'utf8');

/** The text of one step, from its name to the next step. */
function step(name: string): string {
    const start = workflow.indexOf(`- name: ${name}`);
    expect(start, `step « ${name} »`).toBeGreaterThan(-1);
    const next = workflow.indexOf('- name:', start + 1);
    return workflow.slice(start, next === -1 ? undefined : next);
}

describe('Publication of the account emails (TGLA-422)', () => {
    it('starts from develop as well as from main when the emails change', () => {
        const push = workflow.slice(workflow.indexOf('push:'), workflow.indexOf('workflow_dispatch:'));
        expect(push).toMatch(/branches:\s*\n\s*- main\s*\n\s*- develop\s*\n/);
        expect(push).toContain("'supabase/templates/**'");
    });

    it('publishes the emails whatever the branch, and the anti-bot settings only from main', () => {
        expect(step('Deploy Email Templates to Supabase Auth')).not.toContain('github.ref');
        expect(step('Deploy Cloudflare Turnstile anti-bot configuration to Supabase Auth')).toContain("if: github.ref == 'refs/heads/main'");
    });

    it('never runs two publications at once, nor stops one halfway', () => {
        expect(workflow).toMatch(/concurrency:\s*\n\s*group: deploy-infra-services\s*\n\s*cancel-in-progress: false/);
    });
});
