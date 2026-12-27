import { TEST_PASSPHRASE, test, expect, navigateSpa, onboardQuickLocalVault } from './fixtures';
import { setTaxResidence } from './taxHelpers';

/**
 * TGLA-399: a backup used to leave out the household, the returns and the rents, and a restore lost them without a
 * word. Here the answers change after the backup, and the restore brings the saved ones back.
 */
test.describe('Critical Journey 11 — Backup and restore', () => {
  test('the household typed for the tax return comes back from the file', async ({ page }) => {
    await page.route(url => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', route => route.abort());
    await onboardQuickLocalVault(page);
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '75' });
    await navigateSpa(page, '/tax/prepare?year=2025');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByLabel('Date of birth').fill('2004-03-12');
    await page.getByLabel('I am studying').check();
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Documents', exact: true })).toBeVisible();

    await navigateSpa(page, '/settings?tab=data');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Full Account Backup/ }).click();
    await page.getByPlaceholder('Enter your master password').fill(TEST_PASSPHRASE);
    await page.getByRole('button', { name: 'Confirm & Proceed' }).click();
    const file = await (await download).path();

    // The answer changes after the backup: the restore has to bring the saved one back
    await navigateSpa(page, '/tax/prepare?year=2025');
    await page.getByRole('button', { name: /Household/ }).first().click();
    await page.getByLabel('Date of birth').fill('1990-01-01');
    await page.getByLabel('I am studying').uncheck();
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Documents', exact: true })).toBeVisible();

    await navigateSpa(page, '/settings?tab=data');
    await page.getByRole('button', { name: /Restore Backup/ }).click();
    await page.locator('input[type="file"][accept=".json,.zip"]').setInputFiles(file);
    await page.getByText('Reset & Overwrite Mode').click();
    await page.getByRole('button', { name: 'Execute Full Restore' }).click();
    await expect(page.getByText('Restore complete')).toBeVisible();

    await navigateSpa(page, '/tax/prepare?year=2025');
    await page.getByRole('button', { name: /Household/ }).first().click();
    await expect(page.getByLabel('Date of birth')).toHaveValue('2004-03-12');
    await expect(page.getByLabel('I am studying')).toBeChecked();
  });
});
