import { test, expect, expectAccessible, navigateSpa, onboardQuickLocalVault } from './fixtures';

/**
 * Epic E34 (TGLA-286): a property added by hand shows at its purchase price, a dated value revalues it, and the
 * dashboard counts it in the estimated assets and in the allocation, which can leave it out.
 */
const amount = (digits: string): RegExp => new RegExp(digits.replace(/(\d)(?=(\d{3})+$)/g, '$1[\\s,.\\u202f\\u00a0]?'));

test.describe('Critical Journey 5 — Asset held outside the market', () => {
  test('adds a property, revalues it, and sees it in the wealth and the allocation', async ({ page }) => {
    await onboardQuickLocalVault(page);
    // Adding an asset can earn a level: its celebration covers the page until closed
    await page.addLocatorHandler(page.getByRole('button', { name: /^(Continue|Continuer)$/ }), async button => {
      await button.click();
    });

    await navigateSpa(page, '/positions');
    await page.getByRole('button', { name: /^(Add an asset|Ajouter un bien)$/ }).click();
    // Adding an asset is a tab of the Add / import page (TGLA-331), no longer a pop-up
    await expect(page).toHaveURL(/\/import\?tab=asset/);
    const dialog = page.getByTestId('add-asset-form');
    await expect(dialog).toBeVisible();

    await dialog.getByLabel(/^(Class|Classe)$/).selectOption('real_estate');
    await dialog.getByLabel(/^(Name|Nom)$/).fill('Studio Lyon');
    await dialog.getByLabel(/Purchase date|Date d'achat/).fill('2020-02-10');
    await dialog.getByLabel(/Purchase price of the whole property|Prix d'achat du bien entier|Price of one share|Prix d'une part/).fill('200000');
    await expectAccessible(page);
    await dialog.getByRole('button', { name: /^(Add|Ajouter)$/ }).click();
    await expect(page).toHaveURL(/\/positions$/);

    // The property is a position worth its purchase price until a first value
    const row = page.getByRole('row', { name: /Studio Lyon/ });
    await expect(row).toBeVisible({ timeout: 10_000 });
    await expect(row).toContainText(amount('200000'));

    // A dated value revalues it
    await row.getByRole('button', { name: /^(Edit|Modifier)$/ }).click();
    const edit = page.getByRole('dialog');
    await expect(edit).toBeVisible();
    await edit.locator('#valuation-value').fill('230000');
    await edit.getByRole('region', { name: /Valuation history|Historique des valeurs/ })
      .getByRole('button', { name: /^(Add|Ajouter)$/ }).click();
    await expect(edit.getByText(amount('230000')).first()).toBeVisible();
    await expectAccessible(page);
    await edit.getByRole('button', { name: /^(Cancel|Annuler)$/ }).first().click();
    await expect(row).toContainText(amount('230000'), { timeout: 10_000 });

    // The dashboard counts it apart from the financial wealth, and the allocation can leave it out
    await navigateSpa(page, '/');
    const estimated = page.getByText(/Estimated assets|Biens estimés/).first();
    await expect(estimated).toBeVisible({ timeout: 10_000 });
    await expect(estimated).toContainText(amount('230000'));
    const views = page.getByRole('radiogroup', { name: /Assets shown|Biens affichés/ });
    await expect(views.getByRole('radio', { name: /^(All|Tout)$/ })).toHaveAttribute('aria-checked', 'true');
    const quoted = views.getByRole('radio', { name: /^(Quoted|Coté)$/ });

    // On a small laptop, the card is narrow: its list stays inside, the shares are never cut by the next card
    await page.setViewportSize({ width: 1100, height: 900 });
    const list = page.getByTestId('allocation-list');
    await expect(list).toBeVisible();
    const beyond = await list.evaluate(element => element.getBoundingClientRect().right - (element.closest('.rounded-2xl')?.getBoundingClientRect().right ?? 0));
    expect(beyond).toBeLessThan(0);

    await quoted.click();
    await expect(quoted).toHaveAttribute('aria-checked', 'true');
  });
});
