import { expect, test } from '@playwright/test';
import { item, sent, signIn } from './helpers.js';

test.beforeEach(({ page }) => signIn(page, 'anna'));
test.afterEach(({ page }) => sent(page));

test('a price entered while shopping shows on the list, with a hint where another store is cheaper', async ({ page }) => {
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  // Mehl: 1.80 at Migros, 0.79 EUR at Kaufland, which is cheaper even with the VAT refunded and in francs.
  await expect(item(page, 'Mehl').locator('.price .amount')).toHaveText(/1[.,]80/);
  await expect(item(page, 'Mehl').locator('.price .hint')).toContainText('Kaufland');

  await item(page, 'Mehl').locator('.label').click();
  const sheet = page.getByRole('dialog', { name: 'Mehl' });
  await expect(sheet.getByLabel('Heute bei')).toHaveValue(/.+/);
  await sheet.getByLabel('Preis', { exact: true }).fill('0.50');
  await sheet.getByLabel('Preis', { exact: true }).press('Enter');
  await sheet.getByRole('link', { name: 'Produkt bearbeiten' }).click();
  await expect(page.locator('.price-row').first()).toContainText('Migros');
  await page.getByRole('button', { name: 'Zurück' }).click();
  await expect(item(page, 'Mehl').locator('.price .amount')).toHaveText(/0[.,]50/);
  await expect(item(page, 'Mehl').locator('.price .hint')).toHaveCount(0);
});

test('a store abroad shows its currency, and the total without VAT for the refund', async ({ page }) => {
  await page.getByRole('button', { name: 'Kaufland' }).click();
  await expect(item(page, 'Hackfleisch').locator('.price .amount')).toHaveText(/4[.,]99\s*(€|EUR)|(€|EUR)\s*4[.,]99/);
  await expect(page.locator('.totals')).toContainText('Ohne MwSt');
  await expect(page.locator('.vat-note')).toContainText('bis zur MwSt-Rückerstattung');
});

test('done shopping records the price shown for the store, and the next trip finds it', async ({ page }) => {
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await page.getByRole('button', { name: 'Abhaken: Mozzarella' }).click();
  await page.getByRole('button', { name: /Einkauf beenden/ }).click();
  await page.getByRole('dialog', { name: /^Einkauf/ }).getByRole('button', { name: 'Fertig' }).click();
  await expect(item(page, 'Mozzarella')).toHaveCount(0);

  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await page.getByRole('searchbox').fill('Mozzarella');
  await page.getByRole('searchbox').press('Enter');
  await page.getByRole('button', { name: 'Fertig' }).click();
  await item(page, 'Mozzarella').locator('.label').click();
  await page.getByRole('link', { name: 'Produkt bearbeiten' }).click();
  await page.locator('.history summary').click();
  // Today's, not the seed's from an earlier trip.
  const today = new Date().toLocaleDateString('de-CH', { day: 'numeric', month: 'short' });
  await expect(page.locator('.history li').first()).toContainText(`${today} · Migros · abgehakt`);
});
