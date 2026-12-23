/** How full the vault is, and what it would be once new content is written (TGLA-256, TGLA-359). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { vaultUsage } from '../../../../src/services/storage/vaultUsage';
import { BROWSER_COPY_MAX_BYTES, VAULT_MAX_RECORD_BYTES, VAULT_MAX_RECORDS } from '../../../../src/services/storage/vaultQuota';

const MB = 1024 * 1024;

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllEnvs());

describe('vaultUsage', () => {
  it('measures the largest record on this computer, about 40 % larger once encrypted', () => {
    appStorage.setItem('glassfolio_one', 'x'.repeat(MB));
    appStorage.setItem('glassfolio_two', 'x'.repeat(2 * MB));
    appStorage.setItem('theme', 'x'.repeat(MB));
    expect(vaultUsage()).toBeCloseTo((2 * MB * 1.4) / VAULT_MAX_RECORD_BYTES, 3);
    // New rows go to records of their own: they do not make the largest one grow
    expect(vaultUsage({ bytes: 3 * MB, records: 3 })).toBeCloseTo((2 * MB * 1.4) / VAULT_MAX_RECORD_BYTES, 3);
  });

  it('measures the whole vault online, with what is about to be written, against the copy the browser can keep', () => {
    vi.stubEnv('VITE_DEPLOYMENT_MODE', 'cloud');
    appStorage.setItem('glassfolio_one', 'x'.repeat(MB));
    appStorage.setItem('glassfolio_two', 'x'.repeat(MB));
    expect(vaultUsage()).toBeCloseTo((2 * MB * 1.4) / BROWSER_COPY_MAX_BYTES, 3);
    expect(vaultUsage({ bytes: 2 * MB, records: 1 })).toBeCloseTo((4 * MB * 1.4) / BROWSER_COPY_MAX_BYTES, 3);
  });

  it('counts the records online, their number is limited too', () => {
    vi.stubEnv('VITE_DEPLOYMENT_MODE', 'cloud');
    for (let index = 0; index < 60; index += 1) appStorage.setItem(`glassfolio_record_${index}`, 'x');
    expect(vaultUsage()).toBeCloseTo(60 / VAULT_MAX_RECORDS, 6);
    expect(vaultUsage({ bytes: 10, records: 8 })).toBeGreaterThan(1);
  });
});
