/** What the assistant can complete about institutions and accounts for a declaration (TGLA-360), with the user's approval. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async importOriginal => ({ ...(await importOriginal<typeof import('../../../../../src/services/db')>()), delay: () => Promise.resolve() }));

import { db } from '../../../../../src/services/db';
import { vaultService } from '../../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../../src/services/security/authService';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../../src/services/ai/tools';

const tool = (name: string) => aiToolRegistry.getAllTools().find(item => item.name === name)!;

beforeEach(async () => {
  aiToolRegistry.clear();
  registerAllStandardTools();
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('tools@example.test', 'Accounts-Tools-Key-2026!#xx', 'Tools');
  db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'IBKR', type: 'broker', country: 'IE' } as never]);
  db.saveAccounts([{ id: 'acc', ownerId: 'u', instituteId: 'inst', name: 'CTO', type: 'investment', wrapperType: 'CTO', defaultCurrency: 'EUR', isActive: true } as never]);
});

describe('details of institutions and accounts', () => {
  it('waits for the user before changing anything', () => {
    expect(tool('set_institution_details').requiresConfirmation).toBe(true);
    expect(tool('set_account_details').requiresConfirmation).toBe(true);
  });

  it('completes an institution, then lists what it holds', async () => {
    expect(await tool('set_institution_details').execute({ institutionId: 'inst', legalName: 'Interactive Brokers Ireland Limited', address: 'Dublin' })).toEqual({ success: true });
    expect(await tool('set_account_details').execute({ accountId: 'acc', openedAt: '2019-05-02', numberEnding: 'U1234567' })).toEqual({ success: true });
    expect(await tool('list_institutions').execute({})).toEqual([expect.objectContaining({
      legalName: 'Interactive Brokers Ireland Limited', address: 'Dublin', accounts: [expect.objectContaining({ openedAt: '2019-05-02', numberEnding: '4567' })],
    })]);
  });

  it('leaves what it was not asked to change, and passes on why a detail is refused', async () => {
    await tool('set_account_details').execute({ accountId: 'acc', openedAt: '2019-05-02' });
    expect(await tool('set_account_details').execute({ accountId: 'acc', closedAt: '2018-01-01' })).toEqual({ success: false, error: 'closed_before_opened' });
    expect(db.getAccountById('acc')).toMatchObject({ openedAt: '2019-05-02', isActive: true });
  });

  it('sets the tax wrapper of an investment account, among those the app knows', async () => {
    expect(tool('set_account_wrapper').requiresConfirmation).toBe(true);
    expect(await tool('set_account_wrapper').execute({ accountId: 'acc', wrapper: 'PEA' })).toEqual({ success: true });
    expect(db.getAccountById('acc')).toMatchObject({ wrapperType: 'PEA' });
    expect(await tool('set_account_wrapper').execute({ accountId: 'acc', wrapper: 'ROTH_IRA' })).toMatchObject({ success: false, error: 'unknown_wrapper' });
    expect(await tool('set_account_wrapper').execute({ accountId: 'nope', wrapper: 'PEA' })).toEqual({ success: false, error: 'not_found' });
  });
});
