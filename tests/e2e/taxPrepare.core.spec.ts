import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test, expect, expectAccessible, navigateSpa, onboardQuickLocalVault } from './fixtures';
import { box, setTaxResidence } from './taxHelpers';
import type { Page } from '@playwright/test';

/**
 * Epic E58 (TGLA-386): « Prepare my return » from the first question to the PDF, for a student, a couple who let a
 * flat and a British taxpayer. The documents are the fictitious ones of test-data/tax/; the outside world is cut off.
 */

const sample = (name: string): string => fileURLToPath(new URL(`../../test-data/tax/${name}`, import.meta.url));

/** The step named is on screen, its figures are up to date, and it has no blocking accessibility fault. */
async function onStep(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/NaN|undefined|\{\{/);
  await expectAccessible(page);
}

/** Approves the current step; the next one opens. */
async function approve(page: Page, next: string): Promise<void> {
  await page.getByRole('button', { name: 'Looks right, continue' }).click();
  await onStep(page, next);
}

async function importDocument(page: Page, name: string): Promise<void> {
  await page.getByTestId('tax-document-file').setInputFiles(sample(name));
}

/** One line of the total tax, by its name. */
const taxLine = (page: Page, name: string) => page.locator('dl > div').filter({ has: page.getByRole('term').filter({ hasText: new RegExp(`^${name}$`) }) }).getByRole('definition').first();

async function downloadPdf(page: Page): Promise<void> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the summary (PDF)' }).click();
  const file = await (await download).path();
  expect((await fs.readFile(file)).subarray(0, 5).toString('latin1')).toBe('%PDF-');
}

test.describe('Critical Journey 10 — Preparing the tax return', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(url => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', route => route.abort());
    await onboardQuickLocalVault(page);
    await page.addLocatorHandler(page.getByRole('dialog', { name: /Level reached|Badge earned/ }).getByRole('button', { name: 'Continue' }), async button => {
      await button.click();
    });
  });

  test('France, a student: a payslip as a student job, and the pre-filled box to correct', async ({ page }) => {
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '75' });
    await navigateSpa(page, '/tax/prepare?year=2025');
    await onStep(page, 'Before you start');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await onStep(page, 'Household');
    await page.getByLabel('Date of birth').fill('2004-03-12');
    await page.getByLabel('I am studying').check();
    await page.getByRole('button', { name: 'Save and continue' }).click();

    await onStep(page, 'Documents');
    await importDocument(page, 'fr_prefilled_student_2025.pdf');
    await expect(page.getByLabel(/^1AJ/)).toHaveValue('9000');
    await page.getByRole('button', { name: 'Save the document' }).click();
    await expect(page.getByText('Document saved.')).toBeVisible();
    await importDocument(page, 'fr_payslip_student_2025.pdf');
    await expect(page.getByLabel('Amount for the year')).toHaveValue('9000');
    await page.getByLabel('Nature').selectOption({ label: 'Student job' });
    await page.getByRole('button', { name: 'Save these figures' }).click();
    await approve(page, 'Income');

    // €9,000 less the €5,405 exempt for a student of 25 or younger; the administration knows the whole pay
    const salary = page.getByRole('listitem').filter({ hasText: /^1AJ/ });
    await expect(salary).toContainText('€3,595');
    await expect(salary).toContainText('Pre-filled: €9,000');

    await approve(page, 'Deductions and credits');
    await approve(page, 'Checks');
    await approve(page, 'Best choices');
    await approve(page, 'Summary');
    await expect(box(page, '2042', '1AJ')).toHaveText(/^€3,595/);
    // The list of steps scrolls inside its own frame on a narrow screen, never the whole page
    const desktop = page.viewportSize();
    for (const width of [390, 900]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `sideways scroll at ${width}px` }).toBeLessThanOrEqual(0);
    }
    if (desktop) await page.setViewportSize(desktop);
    // No tax at this level: what the employer took comes back, with the 6 € taken on interest
    await expect(page.getByText('To receive')).toBeVisible();
    await expect(page.getByText(/^Return prepared on/)).toBeVisible();
    await downloadPdf(page);

    // The papers to keep (TGLA-403): a tick stays after leaving the page
    const payslips = page.getByRole('checkbox', { name: /^Payslips and employment contract/ });
    await payslips.check();
    await expect(page.getByText(/^1 of \d+ put away$/)).toBeVisible();
    await navigateSpa(page, '/tax');
    await navigateSpa(page, '/tax/prepare?year=2025');
    await onStep(page, 'Summary');
    await expect(payslips).toBeChecked();

    // The tax notice (TGLA-401): the pre-filled €9,000 went through uncorrected, and the app says which box it is
    await page.getByRole('button', { name: /^Copy/ }).click();
    await page.getByLabel('Taxable income').fill('8100');
    await page.getByLabel('Net income tax').fill('0');
    await page.getByRole('button', { name: 'Save the document' }).click();
    const notice = page.locator('section[aria-labelledby="prepare-notice"]');
    await expect(notice.getByRole('row', { name: /Taxable income/ })).toContainText('€8,100');
    await expect(notice.getByText('The tax is the same, but other lines differ.')).toBeVisible();
    await expectAccessible(page);

    // « What if… » (TGLA-400) answers from the same year, and keeps nothing
    await navigateSpa(page, '/tax/optimization?year=2025');
    await page.getByRole('button', { name: 'Marriage or civil partnership' }).click();
    await page.getByLabel("The other person's income over a year").fill('42000');
    await page.getByRole('button', { name: 'Work it out' }).click();
    await expect(page.getByText(/^You are €[\d,]+ a year better off$/)).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/NaN|undefined|\{\{/);
    await expectAccessible(page);
  });

  test('France, a wedding of the year: a reminder with its last day, ticked once done', async ({ page }) => {
    // 60 days after a wedding of 1 July: the date of the test never changes the answer
    await page.clock.setSystemTime(new Date('2026-07-20T10:00:00'));
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '31' });
    await navigateSpa(page, '/tax/prepare?year=2026');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByLabel('Status').selectOption({ label: 'Married' });
    await page.getByLabel("Your partner's first name").fill('Alex');
    await page.getByLabel('Date of marriage or Pacs').fill('2026-07-01');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await onStep(page, 'Documents');

    await navigateSpa(page, '/tax');
    await expect(page.getByRole('heading', { name: 'To do' })).toBeVisible();
    await expect(page.getByText('Report your marriage or civil partnership')).toBeVisible();
    await expect(page.getByText('By August 30, 2026')).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Done: Report your marriage or civil partnership' }).click();
    await expect(page.getByText('Report your marriage or civil partnership')).toHaveCount(0);
    await navigateSpa(page, '/tax/optimization');
    await navigateSpa(page, '/tax');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Report your marriage or civil partnership')).toHaveCount(0);
  });

  test("France, a couple with a let flat: the agent's statement and the loan make a real cost regime cheaper", async ({ page }) => {
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '69' });
    await navigateSpa(page, '/tax/prepare?year=2025');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByLabel('Status').selectOption({ label: 'Married' });
    await page.getByRole('button', { name: 'Add a child' }).click();
    await page.getByRole('button', { name: 'Add a child' }).click();
    await expect(page.getByText('Household shares: 3')).toBeVisible();
    await page.getByRole('button', { name: 'Save and continue' }).click();

    await onStep(page, 'Documents');
    await importDocument(page, 'fr_assessment_2024.pdf');
    await expect(page.getByLabel('Reference tax income')).toHaveValue('62300');
    await page.getByRole('button', { name: 'Save the document' }).click();
    await expect(page.getByText('Document saved for 2024.')).toBeVisible();
    await importDocument(page, 'fr_rental_statement_2025.pdf');
    await expect(page.getByLabel('Rent received')).toHaveValue('9600');
    await page.getByLabel('Name of the home').fill('Example flat');
    await page.getByRole('button', { name: 'Save the home' }).click();
    await expect(page.getByText('Document saved.')).toBeVisible();
    await importDocument(page, 'fr_loan_interest_2025.pdf');
    await expect(page.getByLabel('Loan interest')).toHaveValue('2480.35');
    await page.getByLabel('Home', { exact: true }).selectOption({ label: 'Example flat' });
    // The rent already entered stays: the certificate only adds the loan
    await expect(page.getByLabel('Rent received')).toHaveValue('9600');
    await page.getByRole('button', { name: 'Save the home' }).click();
    await expect(page.getByLabel('Loan interest')).toHaveCount(0);

    await approve(page, 'Income');
    await page.getByRole('button', { name: 'Add by hand' }).click();
    await page.getByLabel('Amount for the year').fill('60000');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('1 line ·')).toBeVisible();
    await approve(page, 'Deductions and credits');
    await approve(page, 'Checks');
    await approve(page, 'Best choices');
    await approve(page, 'Summary');
    await expect(box(page, '2042', '1AJ')).toHaveText(/^€60,000/);
    // Rent of the 2044, not the flat 30 % (box 4BE)
    await expect(box(page, '2044', '211')).toHaveText(/^€9,600/);
    await expect(box(page, '2042', '4BE')).toHaveCount(0);
    await expect(taxLine(page, 'Total')).toHaveText(/^€\d/);
    await downloadPdf(page);

    // Kept: the page opens again on the summary
    await navigateSpa(page, '/tax');
    await navigateSpa(page, '/tax/prepare?year=2025');
    await onStep(page, 'Summary');
  });

  test('France, two people living together: two returns, a gift to declare and a rate corrected by hand', async ({ page }) => {
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '31' });
    await navigateSpa(page, '/tax/prepare?year=2025');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByLabel('Status').selectOption({ label: 'Living together, not married or in a Pacs' });
    await page.getByLabel("Your partner's first name").fill('Alex');
    await page.getByLabel('Their date of birth').fill('2003-05-01');
    await page.getByLabel('They are studying').check();
    await page.getByRole('button', { name: 'Add a child' }).click();
    await page.getByLabel("This person's date of birth").fill('2024-02-03');
    await page.getByLabel('Whose child?').selectOption({ label: 'Both of you' });
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await onStep(page, 'Documents');
    await expect(page.getByText('Two returns this year')).toBeVisible();
    await approve(page, 'Income');

    // A gift is not income: it changes no box, but it has to be declared
    await page.getByRole('button', { name: 'Add money received' }).click();
    await page.getByLabel('What is it?').selectOption({ label: 'Gift of money' });
    await page.getByLabel('Received on', { exact: true }).fill('2025-03-02');
    await page.getByLabel('Amount or value').fill('20000');
    await page.getByLabel('Who is this person to you?').selectOption({ label: 'One of your grandparents' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('No tax to pay. This gift is not income, but it has to be declared.')).toBeVisible();
    await expectAccessible(page);

    // The partner's return keeps its own progress
    await page.getByRole('radio', { name: /Return of Alex/ }).or(page.getByRole('button', { name: /Return of Alex/ })).click();
    await expect(page.getByText('No tax to pay. This gift is not income, but it has to be declared.')).toHaveCount(0);

    await navigateSpa(page, '/tax/rates?year=2025');
    await expect(page.getByRole('heading', { level: 1, name: 'Rates used' })).toBeVisible();
    await page.getByLabel('Search for a rate').fill('Sales of the year exempt');
    await page.getByRole('button', { name: /^Correct: Sales of the year exempt/ }).click();
    await page.getByLabel(/^New value/).fill('400');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Paste the address of the official page: it starts with https://')).toBeVisible();
    await page.getByLabel('Address of the official page').fill('https://www.impots.gouv.fr/example');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Corrected by you.')).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/NaN|undefined|\{\{/);
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Corrected by you.')).toHaveCount(0);
  });

  test('United Kingdom: a P60 and a landlord statement fill SA102 and SA105', async ({ page }) => {
    await setTaxResidence(page, 'United Kingdom', { label: 'Nation of residence', value: 'england' });
    await navigateSpa(page, '/tax/prepare?year=2025-26');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await onStep(page, 'Household');
    await page.getByRole('button', { name: 'Save and continue' }).click();

    await onStep(page, 'Documents');
    await importDocument(page, 'uk_p60_2025-26.pdf');
    await expect(page.getByLabel('Amount for the year')).toHaveValue('31200');
    await page.getByRole('button', { name: 'Save these figures' }).click();
    await importDocument(page, 'uk_landlord_statement_2025-26.pdf');
    await expect(page.getByLabel('Rent received')).toHaveValue('12000');
    await page.getByLabel('Name of the home').fill('Example Road');
    await page.getByRole('button', { name: 'Save the home' }).click();
    await approve(page, 'Income');
    await approve(page, 'Deductions and credits');
    await approve(page, 'Checks');
    await approve(page, 'Best choices');
    await approve(page, 'Summary');
    await expect(box(page, 'SA102', '1')).toHaveText(/^£31,200/);
    await expect(box(page, 'SA105', '20')).toHaveText(/^£12,000/);
    // (31,200 + 12,000 − 1,970.50 − 12,570) × 20 % = £5,731.90, of which £3,726 is already paid
    await expect(taxLine(page, 'Total')).toHaveText(/^£5,73/);
    await downloadPdf(page);
  });
});
