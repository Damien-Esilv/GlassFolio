import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect, expectAccessible, navigateSpa, TEST_PASSPHRASE } from './fixtures';
import { downloadPdf, expectNoSidewaysScroll, onStep, openOffline, setTaxResidence } from './taxHelpers';
import type { Locator, Page } from '@playwright/test';

/**
 * Epic E60 (TGLA-436): « Inheritance » from the essentials to the document, with the plan, the dates and each kind of
 * asset, for a couple, for a relative and for a British taxpayer. Every expected figure is worked out by hand, or comes
 * from an official example.
 */

async function goTo(page: Page, step: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Steps of the file' }).getByRole('button', { name: step }).click();
  await onStep(page, step);
}

/** Opens the form of a new line, fills it and saves it. */
async function addLine(page: Page, add: string, texts: Record<string, string>, choices: Record<string, string> = {}): Promise<void> {
  await page.getByRole('button', { name: add }).click();
  const form = page.locator('main form');
  for (const [label, option] of Object.entries(choices)) await form.getByLabel(label, { exact: true }).selectOption({ label: option });
  for (const [label, text] of Object.entries(texts)) await form.getByLabel(label, { exact: true }).fill(text);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
}

/** Fills a field that is saved when the user leaves it. */
async function answer(page: Page, label: string, text: string): Promise<void> {
  await page.getByLabel(label, { exact: true }).fill(text);
  await page.getByLabel(label, { exact: true }).blur();
}

/** The block under a title of the page */
const under = (page: Page, title: string, block: string, level = 3): Locator => page.locator(block).filter({ has: page.getByRole('heading', { level, name: title, exact: true }) });

/** A card of « Pay less »: what fits the file is listed at once */
const way = (page: Page, title: string): Locator => under(page, title, 'article', 4);

const who = (page: Page): Locator => page.getByRole('combobox', { name: 'For whom?' });

test.describe('Critical Journey 11 — An estate, before and after a death', () => {
  test.beforeEach(async ({ page }) => {
    await openOffline(page);
    // Ages, rates and deadlines depend on the day
    await page.clock.setSystemTime(new Date('2026-07-20T10:00:00'));
  });

  test('France, a couple: both deaths, what a gift made now would save, and the document', async ({ page }) => {
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '75' });
    await navigateSpa(page, '/tax');
    await page.locator('main').getByRole('heading', { level: 2, name: 'Inheritance' }).click();
    // What someone who knows nothing of the subject needs comes first, then the one thing to do
    await onStep(page, 'The essentials');
    await expect(under(page, 'How much tax?', 'section')).toContainText('Each child receives €100,000 from each parent without tax');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Enter what is owned' }).click();
    await onStep(page, 'What is owned');
    await addLine(page, 'Add something owned', { Name: 'House', Value: '600000' }, { Type: 'Main home' });
    await addLine(page, 'Add something owned', { Name: 'Savings', Value: '400000' }, { Type: 'Bank and savings accounts' });

    await goTo(page, 'Family and wishes');
    await page.getByLabel('Family situation').selectOption({ label: 'Married' });
    await answer(page, "Partner's first name", 'Alex');
    await answer(page, 'Date of birth: You', '1960-02-03');
    await answer(page, 'Date of birth: Alex', '1962-05-06');
    await addLine(page, 'Add a person', { 'First name': 'Lou', 'Date of birth': '1995-03-04' }, { 'Child of': 'Both' });
    await expectNoSidewaysScroll(page);

    await goTo(page, 'Who receives what');
    // Half of the home less 20 %, half of the savings, 5 % of furniture, less the funeral: 460,500. Alex, 64, has the
    // use of it (40 %): Lou owes the duties of 276,300 − 100,000
    await expect(under(page, 'First death: You', 'section')).toContainText('€33,454');
    // Then 300,000 + 200,000, 5 % of furniture, less the funeral and 100,000
    await expect(under(page, 'Second death: Alex', 'section')).toContainText('€82,894');
    await expect(page.locator('dl').filter({ hasText: 'Tax of both deaths' })).toContainText('€116,348');
    await expectNoSidewaysScroll(page);
    expect(await downloadPdf(page, 'Download PDF')).toBe('glassfolio-estate-fr.pdf');

    await goTo(page, 'Pay less');
    const gift = way(page, 'Give now, without tax');
    // 100,000 given by each, and the 5 % of furniture added to them. In 15 years Alex is 79, and has the use of 30 %:
    // 73,500 less for Lou at 20 %, then 105,000 less
    await expect(gift).toContainText('Saves €35,700');
    await expect(gift).toContainText('Counts after 15 years');
    await gift.getByRole('button', { name: 'How to do it' }).click();
    await expect(gift.getByRole('link', { name: 'Official source' })).toHaveAttribute('href', /^https:/);

    // What they are ready to do gives a plan. 152,500 paid by each into life insurance leaves 300,375 at the first death,
    // so 14,239 on the 80,225 of Lou above 100,000, then 50,869 at the second
    await page.getByRole('radio', { name: /^Easy/ }).check();
    await page.getByRole('radio', { name: /^Nothing/ }).check();
    const plan = under(page, 'The plan', 'section');
    await expect(plan).toContainText('Saves €51,240');
    await expect(plan).toContainText('€65,108');
    await expect(plan.getByRole('heading', { level: 4 })).toHaveText(['1. Pay into life insurance before 70']);

    // The gifts of 2027 come first: 38,135 more from each, 5 % of furniture, at 20 %, on 60 % of it at the first death
    const dates = under(page, 'The next dates', 'section');
    const [nearest, birthday] = [dates.getByRole('listitem').first(), dates.getByRole('listitem').filter({ hasText: 'before the age of 70' }).first()];
    await expect(nearest).toContainText(/€76,270 more can be given without tax.*Possible saving: €12,814/);
    await expect(nearest).toContainText('From January 1, 2027');
    // Those after the next three are folded. The 70th birthday: 152,500, 5 % of furniture, 60 % of it for Lou, at 20 %
    await expect(birthday).toBeHidden();
    await dates.getByText(/^Later \(/).click();
    await expect(birthday).toContainText(/€152,500 can still benefit.*Possible saving: €19,215/);
    await expect(birthday).toContainText('By February 2, 2030');

    // Without the home, only 3,214 then 19,894 would be due
    const home = under(page, 'Asset by asset', 'section').getByRole('listitem').filter({ hasText: 'Main home' }).first();
    await expect(home).toContainText('Adds €93,240 of tax');
    await home.locator('summary').click();
    await expect(home.getByText('The trap to avoid')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);

    await goTo(page, 'After a death');
    await expect(under(page, 'Declare the estate and pay the tax', 'li')).toContainText('Within 6 months');
    await answer(page, 'Date of the death', '2026-07-01');
    await expect(under(page, 'Declare the estate and pay the tax', 'li')).toContainText('By Jan 1, 2027 at the latest');
    await expectNoSidewaysScroll(page);
    // Once it has happened, there is nothing left to give
    await goTo(page, 'Pay less');
    await expect(page.getByText('The death has already happened')).toBeVisible();
  });

  test("France, a relative: what the user would receive, never counted in their wealth nor readable on the disk", async ({ page, dataDir }) => {
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '31' });
    await navigateSpa(page, '/tax/estate');
    await onStep(page, 'The essentials');
    await page.getByRole('button', { name: 'Add a relative' }).click();
    await expectAccessible(page);
    const form = page.locator('main form');
    await form.getByLabel('First name').fill('Monique');
    await form.getByLabel('This person is').selectOption({ label: 'Your father or mother' });
    await form.getByRole('button', { name: 'Create the file' }).click();
    await expect(who(page).locator('option:checked')).toHaveText('Monique');
    await page.getByRole('button', { name: 'Enter what is owned' }).click();
    await onStep(page, 'What is owned');
    await addLine(page, 'Add something owned', { Name: 'Account of Monique', Value: '141500' }, { Type: 'Bank and savings accounts' });
    await addLine(page, 'Add something owned', { Name: 'Furniture', Value: '10000' }, { Type: 'Furniture and belongings' });

    // The official example of service-public: a child who receives 150,000 owes 8,194
    await goTo(page, 'Who receives what');
    await expect(page.getByText('You would receive €150,000 and the tax would be €8,194. You would keep €141,806.')).toBeVisible();

    await who(page).selectOption('household:main');
    await goTo(page, 'What is owned');
    await expect(page.locator('main')).not.toContainText('Account of Monique');
    await navigateSpa(page, '/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/141,500|151,500/);

    // Kept, but only the key of the user opens it
    const files = await fs.readdir(dataDir, { recursive: true, withFileTypes: true });
    const kept = (await Promise.all(files.filter(file => file.isFile()).map(file => fs.readFile(path.join(file.parentPath, file.name), 'utf-8')))).join('\n')
      + await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(kept).toContain('glassfolio_estate');
    expect(kept).not.toMatch(/Monique|141500/);
    await page.reload();
    await page.locator('input[type="password"]').first().fill(TEST_PASSPHRASE);
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator('header button svg.lucide-lock').locator('..')).toBeVisible();
    await navigateSpa(page, '/tax/estate?step=assets');
    await onStep(page, 'What is owned');
    await who(page).selectOption({ label: 'Monique' });
    await expect(page.locator('main')).toContainText('Account of Monique');
  });

  test('United Kingdom: the example of GOV.UK, a home left to a child, and what a charity changes', async ({ page }) => {
    await setTaxResidence(page, 'United Kingdom', { label: 'Nation of residence', value: 'england' });
    await navigateSpa(page, '/tax/estate?step=assets');
    await onStep(page, 'What is owned');
    await addLine(page, 'Add something owned', { Name: 'Savings', Value: '500000' }, { Type: 'Bank and savings accounts' });
    await goTo(page, 'Family and wishes');
    await addLine(page, 'Add a person', { 'First name': 'Ann' }, { 'Family tie': 'Brother or sister' });
    await goTo(page, 'Who receives what');
    // GOV.UK: an estate of 500,000 above a threshold of 325,000 owes 40 % of 175,000
    await expect(under(page, 'Death: You', 'section')).toContainText('£70,000');

    await goTo(page, 'What is owned');
    await addLine(page, 'Add something owned', { Name: 'House', Value: '200000' }, { Type: 'Main home' });
    await goTo(page, 'Family and wishes');
    await addLine(page, 'Add a person', { 'First name': 'Tom' }, { 'Family tie': 'Child' });
    await goTo(page, 'Who receives what');
    // Tom has everything, the home included: 700,000 − 325,000 − 175,000, at 40 %
    await expect(under(page, 'Death: You', 'section')).toContainText('£80,000');
    expect(await downloadPdf(page, 'Download PDF')).toBe('glassfolio-estate-uk.pdf');

    await goTo(page, 'Pay less');
    // 10 % of 375,000 given away, and the rest at 36 %: 162,500 × 36 % = 58,500
    await expect(way(page, 'Leave 10% to a charity')).toContainText('Saves £21,500');
    await expectNoSidewaysScroll(page);

    await goTo(page, 'After a death');
    await answer(page, 'Date of the death', '2026-07-01');
    await expect(under(page, 'Pay the Inheritance Tax', 'li')).toContainText('By Jan 31, 2027 at the latest');
    await expect(under(page, 'Use Tell Us Once', 'li')).toBeVisible();
    await expectNoSidewaysScroll(page);
  });
});
