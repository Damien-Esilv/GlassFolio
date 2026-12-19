import { test, expect, expectAccessible, navigateSpa } from './fixtures';

/**
 * Wealth projection (Epic E43 — TGLA-323): the page opens from the menu, its numbers react to the assumptions,
 * and it passes the accessibility checks.
 */
async function onboardQuickLocalVault(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/signup');
  await page.locator('#signup-name').fill('Projection Holder');
  await page.locator('#signup-password').fill('Projection-Vault-Passphrase-2026!');
  await page.locator('form button[type="submit"]').click();
  const recoveryKeyBox = page.locator('.font-mono.tracking-widest.break-all');
  await expect(recoveryKeyBox).toBeVisible({ timeout: 15_000 });
  const recoveryKey = (await recoveryKeyBox.innerText()).trim();
  await page.locator('input[type="checkbox"]').check();
  await page.locator('#recovery-key-confirmation').fill(recoveryKey.replace(/-/g, '').slice(-4).toUpperCase());
  await page.locator('#recovery-key-confirmation').locator('..').locator('..').locator('button').last().click();
  await expect(page.locator('header button svg.lucide-lock').locator('..')).toBeVisible({ timeout: 15_000 });
}

test.describe('Wealth projection', () => {
  test('projects savings under several scenarios and stays accessible', async ({ page }) => {
    await onboardQuickLocalVault(page);
    await navigateSpa(page, '/analytics/projection');
    const root = page.getByTestId('projection-page');
    await expect(root).toBeVisible({ timeout: 15_000 });

    // Number fields with -/+ buttons (TGLA-333): the text box carries the label
    await root.getByRole('textbox', { name: /^(Starting amount|Patrimoine de départ)$/ }).fill('10000');
    await root.getByRole('textbox', { name: /^(Paid in each month|Versement mensuel)$/ }).fill('300');
    const table = root.getByRole('table');
    await expect(table).toContainText(/My portfolio|Mon patrimoine/);
    await page.getByRole('button', { name: /Fonds euros/ }).click();
    await expect(table).toContainText('Fonds euros');

    await expectAccessible(page);
  });
});
