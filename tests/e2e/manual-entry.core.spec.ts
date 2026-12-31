import { closeCelebrations, test, expect, expectAccessible, navigateSpa, onboardQuickLocalVault } from './fixtures';

/**
 * Epic E35 (TGLA-274): an operation typed by hand builds its position, then deleting it from the
 * Transactions page takes the position away.
 */
test.describe('Critical Journey 4 — Manual entry, position, delete', () => {
  test('adds a buy by hand, sees the position, then deletes the operation', async ({ page }) => {
    await onboardQuickLocalVault(page);
    await closeCelebrations(page);

    await navigateSpa(page, '/import');
    await expect(page.locator('h1')).toBeVisible();

    // Same first step as a file import: a broker and an investment account
    const instituteButtons = page.locator('.max-w-3xl button');
    await instituteButtons.first().click();
    const instNameInput = page.locator('.max-w-3xl input[type="text"]').first();
    if (await instNameInput.isVisible()) {
      await instNameInput.fill('Bourse Direct');
      await instNameInput.locator('..').locator('button').first().click();
    }
    const createAccountToggle = page.locator('.max-w-3xl button svg.lucide-plus').locator('..').last();
    if (await createAccountToggle.isVisible()) {
      await createAccountToggle.click();
      const accountInput = page.locator('.max-w-3xl input[type="text"]').first();
      await accountInput.fill('CTO');
      await page.locator('#new-account-kind').selectOption('CTO');
      await page.locator('#new-account-currency').selectOption('EUR');
      await accountInput.locator('..').locator('button').first().click();
    }

    await page.getByRole('button', { name: /Manual entry|Saisie manuelle/ }).click();
    const form = page.getByRole('form', { name: /Add an operation|Ajouter une opération/ });
    await expect(form).toBeVisible();

    const symbol = form.getByRole('combobox', { name: /Symbol or ISIN|Symbole ou ISIN/ });
    await symbol.fill('AIR.PA');
    await symbol.press('Escape');
    await form.getByLabel(/Asset name|Nom de l'actif/).fill('Airbus');
    await form.getByLabel(/^Quantity|^Quantité/).fill('10');
    await form.getByLabel(/Unit price|Prix unitaire/).fill('150');
    await expectAccessible(page);

    const save = form.getByRole('button', { name: /Save the operation|Enregistrer l'opération/ });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByText(/Operation saved|Opération enregistrée/)).toBeVisible();

    // The position exists, with its buy and sell shortcuts
    await navigateSpa(page, '/positions');
    await expect(page.getByRole('button', { name: /^(Buy|Acheter) AIR\.PA$/ })).toBeVisible({ timeout: 10_000 });

    // Delete it from the Transactions page, in two steps
    await navigateSpa(page, '/transactions');
    await page.locator('#tx-filter-date-range').selectOption('All');
    await page.getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expectAccessible(page);
    await dialog.getByRole('button', { name: /Delete operation|Supprimer l'opération/ }).click();
    await dialog.getByRole('button', { name: /^(Delete|Supprimer)$/ }).click();
    await expect(dialog).toBeHidden();

    await navigateSpa(page, '/positions');
    await expect(page.getByRole('button', { name: /^(Buy|Acheter) AIR\.PA$/ })).toHaveCount(0);
  });
});
