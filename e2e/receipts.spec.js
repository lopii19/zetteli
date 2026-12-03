import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

const receipt = fileURLToPath(new URL('./fixtures/migros-receipt.pdf', import.meta.url));

test.beforeEach(({ page }) => signIn(page, 'anna'));

test("a receipt's lines are matched, the open one first, and their prices saved and remembered", async ({ page }) => {
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: /^Belege/ }).click();
  await page.locator('#receipt-file').setInputFiles(receipt);
  await expect(page.getByRole('heading', { name: 'Migros', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Geschäft').locator('option:checked')).toHaveText('Migros');

  const line = (text) => page.locator('.receipt-line', { hasText: text });
  // Matched by their names: the tomatoes as a compound's end, the cucumber as it is. A tap offers another product.
  await expect(line('Rispentomaten')).toContainText('Tomaten');
  await expect(line('Rispentomaten').getByRole('searchbox')).toHaveCount(0);
  await line('Rispentomaten').getByRole('button').first().click();
  await expect(line('Rispentomaten').getByRole('searchbox')).toBeVisible();
  await line('Rispentomaten').getByRole('button').first().click();

  // Parsley is new: its line is open, with the search ready, and it becomes a product.
  await expect(page.locator('.receipt-line.open')).toHaveCount(1);
  await line('Peterli glatt').getByRole('searchbox').fill('Petersilie');
  await line('Peterli glatt').locator('summary').click();
  await line('Peterli glatt').getByRole('button', { name: 'Obst & Gemüse' }).click();
  await expect(line('Peterli glatt')).toContainText('Petersilie');
  await expect(page.locator('.receipt-line.open')).toHaveCount(0);

  await page.getByRole('button', { name: 'Preise übernehmen' }).click();
  await expect(page.locator('.toast')).toHaveText('3 Preise bei Migros gespeichert');
  await expect(page.locator('section', { hasText: 'Erledigt' })).toContainText('Migros');

  // The same receipt again: every line is remembered.
  await page.locator('#receipt-file').setInputFiles(receipt);
  await expect(page.locator('.receipt-line')).toHaveCount(3);
  await expect(page.locator('.receipt-line.open')).toHaveCount(0);
});

test('a receipt added when the trip ends is confirmed in the sheet, and what it lacks goes back on the list', async ({ page }) => {
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await page.getByRole('button', { name: 'Abhaken: Mozzarella' }).click();
  await expect(page.locator('.totals')).toContainText('offen');
  await page.getByRole('button', { name: /Einkauf beenden/ }).click();
  const trip = page.getByRole('dialog', { name: 'Einkauf bei Migros' });
  await expect(trip).toContainText('Mozzarella');
  await page.locator('#trip-receipt').setInputFiles(receipt);
  // The receipt's lines are remembered from the receipt before; the mozzarella is not on it.
  await expect(trip).toContainText('Beleg gelesen');
  await expect(trip.locator('.receipt-line', { hasText: 'Mozzarella' })).toContainText('Abgehakt, aber nicht auf dem Beleg');
  await trip.getByRole('button', { name: '1 Zeile prüfen' }).click();
  await trip.getByRole('button', { name: /Zurück auf die Liste/ }).click();
  await expect(trip.locator('.receipt-line', { hasText: 'Mozzarella' })).toContainText('Kommt zurück auf die Liste');
  await trip.getByRole('button', { name: /Preise speichern und abschliessen/ }).click();
  await expect(trip).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText('3 Preise bei Migros gespeichert');
  await expect(page.locator('.items li', { hasText: 'Mozzarella' })).not.toHaveClass(/checked/);
});
