import { expect, test } from '@playwright/test';
import { item, sent, signIn } from './helpers.js';

test.beforeEach(({ page }) => signIn(page, 'anna'));
test.afterEach(({ page }) => sent(page));

test('a price entered while shopping shows on the list, with a hint where another store is cheaper', async ({ page }) => {
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  // Flour: 1.80 at Migros, 0.79 EUR at Kaufland, which is cheaper even with the VAT refunded and in francs.
  await expect(item(page, 'Flour').locator('.price .amount')).toHaveText(/1[.,]80/);
  await expect(item(page, 'Flour').locator('.price .hint')).toContainText('Kaufland');

  await item(page, 'Flour').locator('.label').click();
  const sheet = page.getByRole('dialog', { name: 'Flour' });
  await expect(sheet.getByLabel('Heute bei')).toHaveValue(/.+/);
  await sheet.getByLabel('Preis', { exact: true }).fill('0.50');
  await sheet.getByLabel('Preis', { exact: true }).press('Enter');
  await sheet.getByRole('button', { name: 'Produkt bearbeiten' }).click();
  // The product's sheet says where it is cheapest on the row of its prices.
  await expect(page.locator('.product-sheet summary')).toContainText('bei Migros');
  // A tap above the sheet cancels it.
  await page.mouse.click(10, 10);
  await expect(page.locator('.product-sheet')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  await expect(item(page, 'Flour').locator('.price .amount')).toHaveText(/0[.,]50/);
  await expect(item(page, 'Flour').locator('.price .hint')).toHaveCount(0);
});

test('a store abroad shows its currency, and the total without VAT for the refund', async ({ page }) => {
  await page.getByRole('button', { name: 'Kaufland' }).click();
  await expect(item(page, 'Minced meat').locator('.price .amount')).toHaveText(/4[.,]99\s*(€|EUR)|(€|EUR)\s*4[.,]99/);
  await expect(page.locator('.totals')).toContainText(/Ohne MwSt \(ab .*50[.,]01/);
  await expect(page.locator('.totals')).not.toContainText('Rückerstattung');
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
  await page.getByRole('button', { name: 'Produkt bearbeiten' }).click();
  await page.locator('.product-sheet summary').click();
  // Today's, not the seed's from an earlier trip.
  const today = new Date().toLocaleDateString('de-CH', { day: 'numeric', month: 'short' });
  await expect(page.locator('.product-sheet details li').first()).toContainText(`${today} · Migros · abgehakt`);
});

test('a store without prices shows none in its view, and a household without prices none at all', async ({ page }) => {
  const storePrices = async (name, on) => {
    await page.getByRole('link', { name: 'Einstellungen' }).click();
    await page.getByRole('link', { name: /^Geschäfte und Gänge/ }).click();
    await page.getByRole('link', { name: new RegExp(`^${name}`) }).click();
    await page.getByRole('switch', { name: 'Preise' }).setChecked(on);
    await page.goto('/#/');
  };
  const householdPrices = async (on) => {
    await page.getByRole('link', { name: 'Einstellungen' }).click();
    await page.getByRole('switch', { name: 'Preise' }).setChecked(on);
    await expect(page.getByRole('link', { name: /^Belege/ })).toHaveCount(on ? 1 : 0);
    await page.goto('/#/');
  };

  await storePrices('Migros', false);
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await expect(item(page, 'Flour')).toBeVisible();
  await expect(page.locator('.price')).toHaveCount(0);
  await item(page, 'Flour').locator('.label').click();
  await expect(page.locator('.item-sheet')).toBeVisible();
  await expect(page.locator('.price-box')).toHaveCount(0);
  await page.locator('.backdrop').click();
  // Elsewhere the other stores' prices still show, without a hint at the one that has none.
  await page.getByRole('button', { name: 'Kaufland' }).click();
  await expect(item(page, 'Flour').locator('.price .amount')).toHaveText(/0[.,]79/);
  await storePrices('Migros', true);
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await expect(item(page, 'Flour').locator('.price .amount')).toBeVisible();

  await householdPrices(false);
  await page.getByRole('button', { name: 'Alle' }).click();
  await expect(item(page, 'Flour')).toBeVisible();
  await expect(page.locator('.price')).toHaveCount(0);
  await householdPrices(true);
  await expect(item(page, 'Flour').locator('.price .amount')).toBeVisible();
});

test("a household's own unit counts packages, and what is sold loose costs its share of the kilogram", async ({ page }) => {
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: /^Einheiten/ }).click();
  await page.getByRole('button', { name: 'Neue Einheit' }).click();
  const unit = page.locator('dialog.sheet');
  // A unit is one word that is no unit of the app's.
  await unit.getByLabel('Name').fill('kg');
  await expect(unit.getByLabel('Name')).toHaveJSProperty('validationMessage', 'Ein Wort, das keine Zahl und keine vorhandene Einheit ist.');
  await unit.getByLabel('Name').fill('Sack');
  await unit.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.rows')).toContainText('Sack');
  await expect(page.locator('.rows')).toContainText('zählt Packungen');

  await page.goto('/#/');
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await item(page, 'Flour').locator('.label').click();
  const sheet = page.getByRole('dialog', { name: 'Flour' });
  await sheet.getByLabel('Preis', { exact: true }).fill('2');
  await sheet.getByLabel('Preis', { exact: true }).press('Enter');
  // Three sacks are three packages of a kilogram.
  await sheet.getByLabel('Menge').fill('3');
  await sheet.getByLabel('Menge').press('Tab');
  await sheet.getByLabel('Einheit', { exact: true }).selectOption('Sack');
  await expect(item(page, 'Flour')).toContainText('3 Sack');
  await expect(item(page, 'Flour').locator('.price .amount')).toHaveText(/6[.,]00/);
  // Half a kilogram needs a whole package, until the flour is sold loose.
  await sheet.getByLabel('Menge').fill('500');
  await sheet.getByLabel('Menge').press('Tab');
  await sheet.getByLabel('Einheit', { exact: true }).selectOption('g');
  await expect(item(page, 'Flour').locator('.price .amount')).toHaveText(/2[.,]00/);
  await sheet.getByRole('button', { name: 'Produkt bearbeiten' }).click();
  await page.locator('.product-sheet').getByRole('switch', { name: 'Offen verkauft, nach Gewicht' }).check();
  await page.locator('.product-sheet').getByRole('button', { name: 'Speichern' }).click();
  await expect(item(page, 'Flour').locator('.price .amount')).toHaveText(/1[.,]00/);
  await sheet.getByRole('button', { name: 'Fertig' }).click();

  // Quick add reads the unit, in the plural too.
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await page.getByRole('searchbox').fill('2 Säcke Flour');
  await page.getByRole('searchbox').press('Enter');
  await page.getByRole('button', { name: 'Fertig' }).click();
  await expect(item(page, 'Flour')).toContainText('+ 2 Sack');
});
