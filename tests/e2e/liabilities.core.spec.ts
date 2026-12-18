import { test, expect, expectAccessible, navigateSpa } from './fixtures';

/**
 * Loans (Epic E09 — TGLA-293): create a loan, read its schedule, simulate an early repayment, record a new rate;
 * a short consumer loan with its simpler form, and an insurance from another insurer debited apart.
 */
async function onboardQuickLocalVault(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/signup');
  await page.locator('#signup-name').fill('Loan Holder');
  await page.locator('#signup-password').fill('Loan-Vault-Passphrase-2026!');
  await page.locator('form button[type="submit"]').click();
  const recoveryKeyBox = page.locator('.font-mono.tracking-widest.break-all');
  await expect(recoveryKeyBox).toBeVisible({ timeout: 15_000 });
  const recoveryKey = (await recoveryKeyBox.innerText()).trim();
  await page.locator('input[type="checkbox"]').check();
  await page.locator('#recovery-key-confirmation').fill(recoveryKey.replace(/-/g, '').slice(-4).toUpperCase());
  await page.locator('#recovery-key-confirmation').locator('..').locator('..').locator('button').last().click();
  await expect(page.locator('header button svg.lucide-lock').locator('..')).toBeVisible({ timeout: 15_000 });
}

const PAYMENT = /1[\s  ,.]?109[.,]20/;

test.describe('Loans — schedule, simulator and dated changes', () => {
  test('creates a loan and works with its schedule', async ({ page }) => {
    await onboardQuickLocalVault(page);
    await navigateSpa(page, '/liabilities');
    await expect(page.getByTestId('liabilities-page')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: /Add a loan|Ajouter un emprunt/ }).first().click();
    await page.getByLabel(/^(Name|Nom)$/).fill('Flat');
    await page.getByLabel(/Capital borrowed|Capital emprunté/).fill('200000');
    await page.getByLabel(/Annual rate|Taux annuel/).fill('3');
    await page.getByLabel(/Funds released on|Fonds débloqués le/).fill('2024-01-15');
    await page.getByLabel(/^(Duration|Durée)/).fill('240');
    await page.getByRole('button', { name: /Save the loan|Enregistrer l'emprunt/ }).click();

    const detail = page.getByTestId('liability-detail');
    await expect(detail).toBeVisible();
    await expect(page.getByTestId('loan-list')).toContainText(PAYMENT);
    await expect(detail.getByTestId('schedule')).toContainText(PAYMENT);
    await expectAccessible(page);

    // Early repayment simulator: nothing saved, penalty and interest saved shown
    await detail.getByLabel(/^(Amount|Montant)$/).last().fill('30000');
    await detail.getByRole('button', { name: /^(Simulate|Simuler)$/ }).click();
    await expect(detail.getByTestId('simulation')).toBeVisible();

    // A new rate from a date
    await detail.getByLabel(/^(Rate \(%\)|Taux \(%\))$/).fill('2');
    await detail.getByRole('button', { name: /Record the change|Enregistrer le changement/ }).click();
    await expect(detail.locator('ul li').first()).toContainText(/2 %/);

    // The loan weighs on net worth on the dashboard
    await navigateSpa(page, '/');
    await expect(page.getByTestId('net-worth-widget')).toBeVisible({ timeout: 15_000 });
  });

  test('keeps a consumer loan simple and takes an insurance debited apart', async ({ page }) => {
    await onboardQuickLocalVault(page);
    await navigateSpa(page, '/liabilities');
    await expect(page.getByTestId('liabilities-page')).toBeVisible({ timeout: 15_000 });

    // Consumer credit: no deferral, 24 months by default, insurance only when asked
    await page.getByRole('button', { name: /Add a loan|Ajouter un emprunt/ }).first().click();
    await page.getByRole('combobox', { name: /^(Kind|Type)$/ }).selectOption('consumer');
    await expect(page.getByLabel(/^(Duration|Durée)/)).toHaveValue('24');
    await expect(page.getByLabel(/Deferral|Différé/)).toHaveCount(0);
    await expect(page.getByTestId('insurance-fields')).toHaveCount(0);
    await page.getByLabel(/^(Name|Nom)$/).fill('Washing machine');
    await page.getByLabel(/Capital borrowed|Capital emprunté/).fill('3000');
    await page.getByLabel(/Annual rate|Taux annuel/).fill('4.9');
    await page.getByRole('button', { name: /Save the loan|Enregistrer l'emprunt/ }).click();

    const detail = page.getByTestId('liability-detail');
    await expect(detail).toBeVisible();
    await expect(detail.getByTestId('payment-split')).toContainText(/no insurance|sans assurance/);

    // Repaying 3 000 at once is under the 10 000 threshold of consumer credit: no penalty
    await detail.getByRole('combobox', { name: /^(Effect|Effet)$/ }).selectOption('full');
    await detail.getByRole('button', { name: /^(Simulate|Simuler)$/ }).click();
    await expect(detail.getByTestId('simulation').locator('dd').first()).toHaveText(/0[.,]00/);

    // Insurance from another insurer, debited apart from the installment
    await detail.getByRole('combobox', { name: /^(Change|Changement)$/ }).selectOption('insurance');
    await detail.getByRole('combobox', { name: /Premium based on|Prime calculée sur/ }).selectOption('fixed');
    await detail.getByLabel(/^(Monthly premium|Prime mensuelle)$/).fill('5');
    await detail.getByLabel(/Insurer|Assureur/).fill('Mutual insurer');
    await detail.getByLabel(/Debited apart|Prélevée à part/).check();
    await detail.getByRole('button', { name: /Record the change|Enregistrer le changement/ }).click();
    await expect(detail.locator('ul li').first()).toContainText(/Mutual insurer · (debited apart|prélevée à part)/);
    await expectAccessible(page);
  });
});
