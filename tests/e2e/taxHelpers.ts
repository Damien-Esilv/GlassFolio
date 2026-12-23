import { navigateSpa } from './fixtures';
import type { Page } from '@playwright/test';

/** Sets where the user pays tax, as the settings do. */
export async function setTaxResidence(page: Page, country: string, subdivision: { label: string; value: string }): Promise<void> {
  await navigateSpa(page, '/settings?tab=fiscal');
  await page.getByRole('combobox', { name: 'Tax Residence' }).selectOption({ label: country });
  await page.getByRole('combobox', { name: subdivision.label }).selectOption(subdivision.value);
}

/** The value of a box of the return, as shown on its line. */
export const box = (page: Page, form: string, id: string) => page
  .locator(`section[aria-labelledby="tax-form-${form}"]`)
  .getByRole('row')
  .filter({ has: page.getByRole('cell', { name: id, exact: true }) })
  .getByRole('cell')
  .last();
