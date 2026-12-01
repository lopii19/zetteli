import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

const receipt = fileURLToPath(new URL('./fixtures/migros-receipt.pdf', import.meta.url));

test.beforeEach(({ page }) => signIn(page, 'anna'));

test("a receipt's lines are matched, confirmed, and their prices saved and remembered", async ({ page }) => {
  await page.getByRole('link', { name: 'Belege' }).click();
  await page.locator('#receipt-file').setInputFiles(receipt);
  await expect(page.getByRole('heading', { name: 'Migros', level: 1 })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Geschäft' }).getByRole('button', { name: 'Migros' })).toHaveAttribute('aria-pressed', 'true');

  const line = (text) => page.locator('.receipt-line', { hasText: text });
  // Matched by their names: the tomatoes as a compound's end, the cucumber as it is.
  await expect(line('Rispentomaten')).toContainText('Tomaten');
  await expect(line('Rispentomaten').locator('.badge')).toHaveText('Vorschlag');
  await line('Rispentomaten').getByRole('button', { name: 'Stimmt' }).click();
  await expect(line('Rispentomaten').locator('.badge')).toHaveText('Bestätigt');

  // Parsley is new: it becomes a product.
  await expect(line('Peterli glatt').locator('.badge')).toHaveText('Offen');
  await line('Peterli glatt').getByRole('button', { name: 'Produkt wählen' }).click();
  await line('Peterli glatt').getByRole('searchbox').fill('Petersilie');
  await line('Peterli glatt').locator('summary').click();
  await line('Peterli glatt').getByRole('button', { name: 'Obst & Gemüse' }).click();
  await expect(line('Peterli glatt')).toContainText('Petersilie');

  await page.getByRole('button', { name: 'Preise übernehmen' }).click();
  await expect(page.locator('.toast')).toHaveText('3 Preise bei Migros gespeichert');
  await expect(page.locator('section', { hasText: 'Erledigt' })).toContainText('Migros');

  // The same receipt again: every line is remembered.
  await page.locator('#receipt-file').setInputFiles(receipt);
  await expect(page.locator('.receipt-line .badge')).toHaveText(['Gemerkt', 'Gemerkt', 'Gemerkt']);
});
