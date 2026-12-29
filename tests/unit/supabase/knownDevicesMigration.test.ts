import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Static guards on migration 0009 (Epic E36, TGLA-313); run it on a local Supabase stack for an end-to-end check. */
describe('known devices migration (0009)', () => {
    const sql = readFileSync(join(__dirname, '../../../supabase/migrations/0009_known_devices.sql'), 'utf8');
    const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
    const fn = sql.slice(sql.indexOf('FUNCTION public.glassfolio_register_device'));

    it('stores only a SHA-256 hash and a short label, never an IP address', () => {
        expect(sql).toMatch(/device_hash ~ '\^\[0-9a-f\]\{64\}\$'/);
        expect(sql).toMatch(/char_length\(label\) <= 80/);
        expect(code.toLowerCase()).not.toMatch(/\bip\b|inet|location/);
    });

    it('lets users read and forget only their own devices, with the vault MFA rule, and write nothing directly', () => {
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('FORCE ROW LEVEL SECURITY');
        expect(sql).toMatch(/GRANT SELECT, DELETE ON TABLE public\.known_devices TO authenticated/);
        expect(sql).not.toMatch(/GRANT[^;]*INSERT[^;]*known_devices/);
        expect(sql).toMatch(/USING \(\(SELECT auth\.uid\(\)\) = user_id\)/);
        expect(sql).toMatch(/AS RESTRICTIVE FOR ALL TO authenticated[\s\S]*glassfolio_mfa_satisfied/);
    });

    it('registers devices for the caller only, with a fixed search path, closed to anonymous users', () => {
        expect(fn).toContain('v_uid UUID := auth.uid()');
        expect(fn).toMatch(/SET search_path = public/);
        expect(fn).toMatch(/IF v_uid IS NULL THEN/);
        expect(fn).toMatch(/glassfolio_mfa_satisfied\(\)/);
        expect(fn).toMatch(/OFFSET 50/);
        expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.glassfolio_register_device\(TEXT, TEXT\) FROM PUBLIC, anon/);
        expect(fn).not.toMatch(/user_id\s*=\s*p_/);
    });
});
