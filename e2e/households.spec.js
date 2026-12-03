import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

test('a user creates a household in its colour, hides it, archives it and brings it back', async ({ page }) => {
  await signIn(page, 'ben');
  await page.goto('/#/settings');
  const sheet = page.locator('dialog.households');
  const over = page.locator('dialog:not(.households)');
  const shown = page.locator('.card.household');
  await page.getByRole('button', { name: 'Wechseln' }).click();
  await sheet.getByRole('button', { name: 'Neuer Haushalt' }).click();
  await over.getByLabel('Name').fill('Zeltlager');
  // Muster is yellow, so the new household starts with the next accent.
  await expect(over.getByRole('radio', { name: 'Orange' })).toHaveAttribute('aria-checked', 'true');
  await over.getByRole('radio', { name: 'Violett' }).click();
  await over.getByRole('button', { name: 'Hinzufügen und wechseln' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(shown).toContainText('Zeltlager');
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'purple');

  // The household shown is hidden or archived from its row in the sheet, which then shows the one left.
  const settle = async (button) => {
    await page.getByRole('button', { name: 'Wechseln' }).click();
    await sheet.getByRole('button', { name: 'Mehr zu Zeltlager' }).click();
    await sheet.getByRole('button', { name: button }).click();
    await over.getByRole('button', { name: button }).click();
    await expect(shown).toContainText('Muster');
    await expect(page.locator('html')).toHaveAttribute('data-accent', 'yellow');
    await sheet.locator('details.away summary').click();
  };
  const away = sheet.locator('details.away');

  await settle('Haushalt ausblenden');
  await expect(away).toContainText('Von dir ausgeblendet');
  await away.getByRole('button', { name: 'Einblenden' }).click();
  await expect(away).toHaveCount(0);
  await sheet.getByRole('button', { name: /^Zeltlager/ }).click();
  await expect(shown).toContainText('Zeltlager');

  await settle('Haushalt archivieren');
  await expect(away).toContainText('Archiviert');
  await away.getByRole('button', { name: 'Wiederherstellen' }).click();
  await expect(sheet.getByRole('button', { name: /^Zeltlager/ })).toBeVisible();
});
