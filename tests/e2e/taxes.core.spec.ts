import fs from 'node:fs/promises';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { test, expect, expectAccessible, navigateSpa, onboardQuickLocalVault } from './fixtures';
import type { Page } from '@playwright/test';

/**
 * Epic E55 (TGLA-367): from a broker's file to the boxes of the return, in France and in the United Kingdom.
 * The outside world is cut off: a price nobody quotes is asked to the user, as when a source is down.
 */

const COINBASE_HEADER = [
  'Transactions',
  'User,Example User,00000000-0000-4000-8000-000000000001',
  'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Spot Price,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes',
];

interface ImportTarget {
  institution: string;
  account: string;
  kind: string;
  currency: string;
  /** Rows of the file, all expected to be imported */
  operations: number;
}

/** Imports a file into a new account and waits for the wizard to say it is done. */
async function importFile(page: Page, target: ImportTarget, rows: string[]): Promise<void> {
  await navigateSpa(page, '/import');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByPlaceholder('Institution name...').fill(target.institution);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('button', { name: 'Create new account' }).click();
  await page.getByPlaceholder('Account name...').fill(target.account);
  await page.locator('#new-account-kind').selectOption(target.kind);
  await page.locator('#new-account-currency').selectOption(target.currency);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();

  await page.locator('input[type="file"]').setInputFiles({ name: `${target.account}.csv`, mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n'), 'utf-8') });
  await page.getByRole('button', { name: 'Analyze Data' }).click();
  await page.getByRole('button', { name: /^Import \d+ Transactions?$/ }).click();
  await expect(page.getByText(`Successfully imported ${target.operations} transactions`)).toBeVisible();
  // Leaves the wizard on its last step: the next import starts afresh
  await page.getByRole('button', { name: 'Go to Dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeHidden();
}

/** Sets where the user pays tax, as the settings do. */
async function setTaxResidence(page: Page, country: string, subdivision: { label: string; value: string }): Promise<void> {
  await navigateSpa(page, '/settings?tab=fiscal');
  await page.getByRole('combobox', { name: 'Tax Residence' }).selectOption({ label: country });
  await page.getByRole('combobox', { name: subdivision.label }).selectOption(subdivision.value);
}

/** Types the earned income of the year on the page of the return. */
async function enterIncome(page: Page, amount: string): Promise<void> {
  await page.getByRole('button', { name: 'Add by hand' }).click();
  await page.getByLabel('Amount for the year').fill(amount);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('1 line ·')).toBeVisible();
}

/** A December payslip of an invented employer: 28,800 net taxable since January. */
async function decemberPayslip(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const sheet = document.addPage([595, 842]);
  [
    'ACME CONSEIL SAS',
    'BULLETIN DE PAIE',
    'Période du 01/12/2025 au 31/12/2025',
    'Salaire de base 151,67 3 000,00',
    'Net à payer avant impôt sur le revenu 2 345,67',
    'Net imposable 2 400,00 28 800,00',
  ].forEach((line, index) => sheet.drawText(line, { x: 50, y: 780 - index * 24, size: 11, font }));
  return Buffer.from(await document.save());
}

/** The value of a box of the return, as shown on its line. */
const box = (page: Page, form: string, id: string) => page
  .locator(`section[aria-labelledby="tax-form-${form}"]`)
  .getByRole('row')
  .filter({ has: page.getByRole('cell', { name: id, exact: true }) })
  .getByRole('cell')
  .last();

/** A page of the module opens, with real figures and no blocking accessibility fault. */
async function expectPageReads(page: Page, path: string, title: string): Promise<void> {
  await navigateSpa(page, path);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/NaN|undefined/);
  await expectAccessible(page);
}

test.describe('Critical Journey 9 — From a file to the tax return', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(url => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', route => route.abort());
    await onboardQuickLocalVault(page);
    // An import can earn a level: its celebration covers the page until closed
    await page.addLocatorHandler(page.getByRole('dialog', { name: /Level reached|Badge earned/ }).getByRole('button', { name: 'Continue' }), async button => {
      await button.click();
    });
  });

  test('France: a payslip, shares and crypto reach their boxes, a missing price is asked for, and the document is a real PDF', async ({ page }) => {
    await setTaxResidence(page, 'France', { label: 'Department of residence', value: '75' });
    await importFile(page, { institution: 'Bourse Direct', account: 'CTO', kind: 'CTO', currency: 'EUR', operations: 2 }, [
      'Date,Type,Symbol,Name,Quantity,Unit Price,Amount,Currency,Fee',
      '2025-02-10,Buy,AIR.PA,Airbus,10,150.00,-1500.00,EUR,0',
      '2025-06-16,Sell,AIR.PA,Airbus,10,180.00,1800.00,EUR,0',
    ]);
    await importFile(page, { institution: 'Coinbase', account: 'Coinbase', kind: 'CRYPTO', currency: 'EUR', operations: 3 }, [
      ...COINBASE_HEADER,
      '1,2025-01-12T11:20:00Z,Buy,ETH,2,EUR,€1000.00,€2000.00,€2000.00,€0.00,Bought 2 ETH',
      '2,2025-01-13T11:20:00Z,Buy,SOL,10,EUR,€100.00,€1000.00,€1000.00,€0.00,Bought 10 SOL',
      '3,2025-09-01T18:10:00Z,Sell,ETH,1,EUR,€1500.00,€1500.00,€1500.00,€0.00,Sold 1 ETH',
    ]);

    await navigateSpa(page, '/tax/declaration?year=2025');
    await page.getByTestId('payslip-file').setInputFiles({ name: 'december.pdf', mimeType: 'application/pdf', buffer: await decemberPayslip() });
    await expect(page.getByLabel('Amount for the year')).toHaveValue('28800');
    await page.getByRole('button', { name: 'Save these figures' }).click();
    await expect(page.getByText('1 line ·')).toBeVisible();

    // A sale of crypto needs the value of the whole portfolio that day: nobody quotes SOL here, so it is asked
    await page.getByLabel(/^SOL, on/).fill('120');
    await page.getByRole('button', { name: 'Save prices' }).click();
    await expect(page.getByLabel(/^SOL, on/)).toHaveCount(0);

    await page.getByRole('tab', { name: 'Forms' }).click();
    await expect(box(page, '2042', '3VG')).toHaveText(/^€300/);
    // €1,500 − €3,000 × 1,500 / (2 × 1,500 + 10 × 120) = €428.57
    await expect(box(page, '2042-C', '3AN')).toHaveText(/^€429/);
    await expect(box(page, '2042', '1AJ')).toHaveText(/^€28,800/);
    await expectAccessible(page);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download PDF' }).click();
    const file = await (await download).path();
    expect((await fs.readFile(file)).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    await navigateSpa(page, '/tax/optimization?year=2025');
    await expect(page.getByRole('heading', { name: 'For what you hold' })).toBeVisible();
    await expectAccessible(page);
    await expectPageReads(page, '/tax?year=2025', 'Tax Assistant');
    await expectPageReads(page, '/tax/guide?year=2025', 'Tax Guide');
  });

  test('United Kingdom: a share sale fills SA108 and staking above the trading allowance fills box 17', async ({ page }) => {
    await setTaxResidence(page, 'United Kingdom', { label: 'Nation of residence', value: 'england' });
    await importFile(page, { institution: 'Hargreaves', account: 'GIA', kind: 'GIA', currency: 'GBP', operations: 2 }, [
      'Date,Type,Symbol,Name,Quantity,Unit Price,Amount,Currency,Fee',
      '2025-05-01,Buy,VOD.L,Vodafone,1000,1.00,-1000.00,GBP,0',
      '2025-09-01,Sell,VOD.L,Vodafone,400,1.50,600.00,GBP,0',
    ]);
    await importFile(page, { institution: 'Coinbase', account: 'Coinbase', kind: 'CRYPTO', currency: 'GBP', operations: 1 }, [
      ...COINBASE_HEADER,
      '1,2025-07-01T08:00:00Z,Staking Income,ETH,1,GBP,£2500.00,£2500.00,£2500.00,£0.00,Staking reward',
    ]);

    await navigateSpa(page, '/tax/declaration?year=2025-26');
    await enterIncome(page, '40000');
    await page.getByRole('tab', { name: 'Forms' }).click();
    // 400 × £1.50 − 400 × £1.00, from the Section 104 pool
    await expect(box(page, 'SA108', '26')).toHaveText(/^£200/);
    // £2,500 received, £1,000 tax-free
    await expect(box(page, 'SA100', '17')).toHaveText(/^£1,500/);
    await expectAccessible(page);
    await expectPageReads(page, '/tax?year=2025-26', 'Tax Assistant');
    await expectPageReads(page, '/tax/optimization?year=2025-26', 'Tax Optimization');
    await expectPageReads(page, '/tax/guide?year=2025-26', 'Tax Guide');
  });
});
