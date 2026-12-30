import fs from 'node:fs/promises';
import { expect, expectAccessible, navigateSpa, onboardQuickLocalVault } from './fixtures';
import type { Page } from '@playwright/test';

/** An unlocked app, cut off from the outside world. */
export async function openOffline(page: Page): Promise<void> {
  await page.route(url => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', route => route.abort());
  await onboardQuickLocalVault(page);
  // A level or a badge can be earned on the way: its celebration covers the page until closed
  await page.addLocatorHandler(page.getByRole('dialog', { name: /Level reached|Badge earned/ }).getByRole('button', { name: 'Continue' }), async button => {
    await button.click();
  });
}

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

/** The step named is on screen, its figures are up to date, and it has no blocking accessibility fault. */
export async function onStep(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/NaN|undefined|\{\{/);
  await expectAccessible(page);
}

/** On a narrow screen the list of steps scrolls inside its own frame, never the whole page. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const desktop = page.viewportSize();
  for (const width of [390, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `sideways scroll at ${width}px` }).toBeLessThanOrEqual(0);
  }
  if (desktop) await page.setViewportSize(desktop);
}

/** The button downloads a real PDF; answers its name. */
export async function downloadPdf(page: Page, button: string): Promise<string> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: button }).click();
  const file = await download;
  expect((await fs.readFile(await file.path())).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  return file.suggestedFilename();
}
