import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

test('a user creates a household, hides it, archives it and brings it back', async ({ page }) => {
  await signIn(page, 'ben');
  await page.goto('/#/households');
  await page.getByRole('button', { name: 'Neuer Haushalt' }).click();
  await page.getByLabel('Name').fill('Zeltlager');
  await page.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(page.getByRole('link', { name: 'Zeltlager' })).toBeVisible();

  const settle = async (button, ok) => {
    await page.goto('/#/settings');
    await page.getByRole('button', { name: button }).click();
    await page.getByRole('dialog').getByRole('button', { name: ok ?? button }).click();
    await expect(page.getByRole('link', { name: 'Muster', exact: true })).toBeVisible();
    await page.goto('/#/households');
  };
  const away = page.locator('section', { hasText: 'Ausgeblendet und archiviert' });

  await settle('Haushalt ausblenden');
  await expect(away).toContainText('Von dir ausgeblendet');
  await away.getByRole('button', { name: 'Einblenden' }).click();
  await expect(away).toHaveCount(0);
  await page.getByRole('button', { name: /Zeltlager/ }).click();

  await settle('Haushalt archivieren');
  await expect(away).toContainText('Archiviert');
  await away.getByRole('button', { name: 'Wiederherstellen' }).click();
  await expect(page.getByRole('button', { name: /Zeltlager/ })).toBeVisible();
});
