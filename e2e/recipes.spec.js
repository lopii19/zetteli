import { expect, test } from '@playwright/test';
import { item, signIn } from './helpers.js';

test.beforeEach(({ page }) => signIn(page, 'anna'));

test('a planned recipe goes on the list, turns ready once bought, and is cooked into the history', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan' }).click();
  await page.getByRole('link', { name: /^Paella/ }).click();
  await expect(page.getByRole('radio', { name: 'Geplant' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('link', { name: 'Auf die Liste' }).click();

  // Six portions instead of four: 300 g rice become 450 g. The saffron's pinch is nothing to buy.
  await page.getByRole('button', { name: 'Mehr' }).click();
  await page.getByRole('button', { name: 'Mehr' }).click();
  await expect(page.locator('.ingredient', { hasText: 'Reis' }).locator('.amount')).toHaveText('450 g');
  // Rice is no product yet: it becomes one, and is remembered for the next time.
  await page.locator('.ingredient', { hasText: 'Reis' }).getByRole('button', { name: 'Produkt wählen' }).click();
  await page.locator('.picker summary').click();
  await page.locator('.picker').getByRole('button', { name: 'Vorrat' }).click();
  await expect(page.locator('.ingredient', { hasText: 'Reis' }).getByRole('checkbox')).toBeChecked();
  await page.getByRole('button', { name: /Zutaten? auf die Liste/ }).click();
  await expect(page.locator('.toast')).toContainText('auf der Liste');

  await page.getByRole('link', { name: 'Plan' }).click();
  // Rice, and onions, which the household has as "Zwiebeln".
  await expect(page.locator('.entry', { hasText: 'Paella' })).toContainText('0 von 2 gekauft');

  // Bought: the entry is ready.
  await page.getByRole('link', { name: 'Einkaufsliste' }).click();
  await expect(item(page, 'Reis')).toContainText('450 g');
  await page.getByRole('button', { name: 'Abhaken: Reis' }).click();
  await page.getByRole('button', { name: 'Abhaken: Zwiebeln', exact: true }).click();
  await page.getByRole('button', { name: /Einkauf beenden/ }).click();
  await page.getByRole('link', { name: 'Plan' }).click();
  const ready = page.locator('section', { hasText: 'Bereit' }).locator('.entry', { hasText: 'Paella' });
  await expect(ready).toBeVisible();

  await ready.getByRole('button', { name: 'Gekocht' }).click();
  await expect(page.locator('.entry', { hasText: 'Paella' })).toHaveCount(0);
  await expect(page.locator('.history-list li').first()).toContainText('Paella');
});

test('an idea is text, or a recipe found by its name', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan' }).click();
  await page.getByRole('textbox', { name: 'Idee hinzufügen' }).fill('Raclette bei Oma');
  await page.getByRole('textbox', { name: 'Idee hinzufügen' }).press('Enter');
  await expect(page.locator('section', { hasText: 'Ideen' }).locator('.entry', { hasText: 'Raclette bei Oma' })).toContainText('Notiz');
  await page.getByRole('textbox', { name: 'Idee hinzufügen' }).fill('pizz');
  await page.getByRole('button', { name: 'In den Plan: Pizza' }).click();
  await expect(page.locator('section', { hasText: 'Ideen' }).locator('.entry', { hasText: 'Pizza' })).toContainText('Annas Rezepte');
});
