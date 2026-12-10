// The README's screenshots, on the seed's household in English and dark, at the size of an iPhone 15 Pro's screen as the
// installed app fills it. `make screenshots` runs it on a new database; `make e2e` leaves it out.
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { item, sent } from './helpers.js';

const receipt = fileURLToPath(new URL('./fixtures/migros-receipt.pdf', import.meta.url));
// shot waits until the phone has sent its changes, so the title's line says so instead of what is still sending, and
// until the last toast is gone.
async function shot(page, name) {
  await sent(page);
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10_000 });
  // A new screen comes in through a view transition, which the screenshot would catch halfway.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForFunction(() => document.getAnimations().length === 0);
  await page.screenshot({ path: `../docs/screenshots/${name}.png`, animations: 'disabled' });
}

test.use({ locale: 'en-US', colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 });

test('screenshots', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/login');
  await page.getByLabel('Name').fill('anna');
  await page.getByLabel('Password', { exact: true }).fill('anna');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Shopping List' })).toBeVisible();

  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await expect(item(page, 'Flour').locator('.price .hint')).toContainText('Kaufland');
  await page.getByRole('button', { name: 'Check off: Mozzarella' }).click();
  await page.getByRole('button', { name: 'Check off: Cucumber' }).click();
  await shot(page, 'list');

  await page.getByRole('button', { name: 'Kaufland' }).click();
  await expect(page.locator('.totals')).toContainText('Without VAT');
  await page.locator('.totals').scrollIntoViewIfNeeded();
  await shot(page, 'store-abroad');

  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('searchbox').fill('2 lemons');
  await expect(page.locator('.quick .name')).toHaveText(['Lemons']);
  await shot(page, 'quick-add');
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  await page.getByRole('button', { name: /Done shopping/ }).click();
  await expect(page.getByRole('dialog', { name: 'Trip to Migros' })).toBeVisible();
  await shot(page, 'trip');
  await page.getByRole('dialog', { name: 'Trip to Migros' }).getByRole('button', { name: 'Finish' }).click();

  await page.locator('a[href="#/plan"]').click();
  await expect(page.getByRole('heading', { name: 'Plan', level: 1 })).toBeVisible();
  await shot(page, 'plan');

  await page.locator('a[href="#/recipes"]').click();
  await expect(page.getByRole('heading', { name: 'Recipes', level: 1 })).toBeVisible();
  await shot(page, 'recipes');
  await page.getByRole('link', { name: /Tarte flambée/ }).first().click();
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Tarte flambée');
  await shot(page, 'recipe');

  await page.locator('a[href="#/recipes"]').click();
  await page.getByRole('link', { name: /Paella/ }).first().click();
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Paella');
  await page.locator('a[href^="#/ingredients/"]').click();
  await expect(page.getByRole('button', { name: /ingredients? to the list$/ })).toBeVisible();
  await shot(page, 'ingredients');
  await page.getByRole('link', { name: 'Cancel' }).click();
  await page.locator('a[href="#/plan"]').click();
  await page.locator('a[href="#/history"]').click();
  await expect(page).toHaveURL(/#\/history$/);
  await shot(page, 'history');
  await page.locator('a[href="#/plan"]').click();

  await page.locator('a[href="#/settings"]').click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await shot(page, 'settings');

  await page.getByRole('link', { name: /^Receipts/ }).click();
  await page.locator('#receipt-file').setInputFiles(receipt);
  await expect(page.getByRole('heading', { name: 'Migros', level: 1 })).toBeVisible();
  await shot(page, 'receipt');
});
