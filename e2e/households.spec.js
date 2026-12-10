import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

test('a user creates a household in its colour, hides it, archives it and brings it back', async ({ page }) => {
  await signIn(page, 'ben');
  await page.goto('/#/settings');
  const sheet = page.locator('dialog.households');
  const over = page.locator('dialog:not(.households)');
  const shown = page.locator('.card.household');
  await page.getByRole('button', { name: 'Wechseln' }).click();
  // The sheet holds the focus, not its first household, which would show a ring until the next tap.
  await expect(sheet).toBeFocused();
  await sheet.getByRole('button', { name: 'Neuer Haushalt' }).click();
  await over.getByLabel('Name', { exact: true }).fill('Zeltlager');
  // Smith is yellow, so the new household starts with the next accent.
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
    await expect(shown).toContainText('Smith');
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

test('an admin corrects the currency of a household without prices and deletes it after a yes to its name', async ({ page }) => {
  await signIn(page, 'anna');
  await page.goto('/#/settings');
  const sheet = page.locator('dialog.sheet');
  const shown = page.locator('.card.household');
  await page.getByRole('button', { name: 'Wechseln' }).click();
  await sheet.getByRole('button', { name: 'Neuer Haushalt' }).click();
  const added = sheet.last();
  await added.getByLabel('Name', { exact: true }).fill('Ferienhaus');
  // A currency there is none of is refused in the sheet, as a store's is.
  await added.getByLabel('Währung').fill('abc');
  await added.getByRole('button', { name: 'Hinzufügen und wechseln' }).click();
  await expect(added.getByLabel('Währung')).toHaveJSProperty('validationMessage', 'Diese Währung gibt es nicht.');
  await added.getByLabel('Währung').fill('eur');
  await added.getByRole('button', { name: 'Hinzufügen und wechseln' }).click();
  await expect(shown).toContainText('Ferienhaus');
  await expect(shown).toContainText('EUR');

  await page.getByRole('button', { name: 'Name, Währung und Zeitzone' }).click();
  await sheet.getByLabel('Währung').fill('usd');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(shown).toContainText('USD');

  await page.getByRole('button', { name: 'Name, Währung und Zeitzone' }).click();
  await sheet.getByRole('button', { name: 'Haushalt löschen' }).click();
  await expect(sheet.last()).toContainText('Haushalt löschen: Ferienhaus');
  await sheet.last().getByRole('button', { name: 'Löschen' }).click();
  await expect(shown).toContainText('Smith');
  // Smith has prices, so its currency stays.
  await page.getByRole('button', { name: 'Name, Währung und Zeitzone' }).click();
  await expect(sheet.getByLabel('Währung')).toHaveCount(0);
  await expect(sheet).toContainText('Die Währung bleibt');
});

test('signing out leaves nothing of the household on the phone, only how the device shows the app, and an admin gives up their role only after a yes', async ({ page }) => {
  await signIn(page, 'anna');
  await page.goto('/#/settings/members');
  const sheet = page.locator('dialog.sheet');
  await page.getByRole('button', { name: /Ben/ }).click();
  await sheet.getByRole('radio', { name: 'Admin' }).click();
  await expect(sheet.getByRole('radio', { name: 'Admin' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  await page.getByRole('button', { name: /Anna/ }).click();
  await sheet.first().getByRole('radio', { name: 'Mitglied' }).click();
  await expect(sheet.last()).toContainText('Admin-Rolle abgeben');
  await sheet.last().getByRole('button', { name: 'Abbrechen' }).click();
  await expect(sheet.getByRole('radio', { name: 'Admin' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  await page.getByRole('button', { name: /Ben/ }).click();
  await sheet.getByRole('radio', { name: 'Mitglied' }).click();
  await expect(sheet.getByRole('radio', { name: 'Mitglied' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Fertig' }).click();

  await page.goto('/#/settings/account');
  await page.getByRole('radio', { name: 'Hell' }).click();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page).toHaveURL(/\/logged-out/);
  expect(await page.evaluate(async () => [(await indexedDB.databases()).length, { ...localStorage }])).toEqual([0, { theme: 'light' }]);
});

test('an admin changes a role in a member\'s sheet, a name no login has is refused there, and a user picks their colour', async ({ page }) => {
  await signIn(page, 'anna');
  await page.goto('/#/settings/members');
  const sheet = page.locator('dialog.sheet');
  await page.getByRole('button', { name: /Ben/ }).click();
  await sheet.getByRole('radio', { name: 'Admin' }).click();
  await expect(sheet.getByRole('radio', { name: 'Admin' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('radio', { name: 'Mitglied' }).click();
  await expect(sheet.getByRole('radio', { name: 'Mitglied' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Fertig' }).click();

  // Anna is the household's only admin, and stays one.
  await page.getByRole('button', { name: /Anna/ }).click();
  await expect(sheet.getByRole('radio', { name: 'Mitglied' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Fertig' }).click();

  await page.getByRole('button', { name: 'Mitglied hinzufügen' }).click();
  await sheet.getByLabel('Name oder E-Mail').fill('niemand');
  await sheet.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Keinen Benutzer');
  await sheet.getByRole('button', { name: 'Abbrechen' }).click();

  await page.goto('/#/settings/account');
  await page.getByRole('radio', { name: 'Violett' }).click();
  await page.goto('/#/settings/members');
  await expect(page.locator('.avatar[data-swatch="purple"]')).toHaveText('A');
});

test('an admin invites guests for a stay, a guest joins by its link without a login, and the admin ends the stay', async ({ page, browser }) => {
  await signIn(page, 'anna');
  await page.goto('/#/settings/members');
  const sheet = page.locator('dialog.sheet');
  await page.getByRole('button', { name: 'Gäste für einen Aufenthalt einladen' }).click();
  await sheet.getByLabel('Wofür').fill('Skiwoche');
  await sheet.getByRole('button', { name: 'Link erstellen' }).click();
  await expect(sheet.getByRole('button', { name: 'Teilen' })).toBeVisible();
  const link = await sheet.getByLabel('Link', { exact: true }).inputValue();
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  const stay = page.locator('.stay');
  await expect(stay).toContainText('Noch niemand ist beigetreten.');

  // The guest's phone has no session: the link asks for a name and opens the app.
  const context = await browser.newContext({ locale: 'de-CH' });
  const guest = await context.newPage();
  await guest.goto(link);
  await expect(guest.getByRole('heading', { name: 'Smith' })).toBeVisible();
  await guest.getByLabel('Dein Name').fill('Mara');
  await guest.getByRole('button', { name: 'Beitreten' }).click();
  await expect(guest.getByRole('heading', { name: 'Einkaufsliste' })).toBeVisible();
  await expect(guest.locator('.household-name')).toContainText('Gast · noch 7 Tage');
  await guest.goto(`${new URL(link).origin}/#/settings/members`);
  await expect(guest.locator('.row', { hasText: 'Mara' })).toContainText('Gast');
  await expect(guest.getByRole('button', { name: /Gäste.*einladen/ })).toHaveCount(0);

  await page.reload();
  await expect(stay).toContainText('Mara');
  await stay.getByRole('button', { name: 'Aufenthalt beenden' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Aufenthalt beenden' }).click();
  await expect(stay).toHaveCount(0);
  await guest.goto(link);
  await expect(guest.getByRole('heading', { name: 'Dieser Link öffnet keinen Haushalt mehr.' })).toBeVisible();
  await context.close();
});

test('a user changes their password in a sheet, and their phone greets them when they sign in again', async ({ page, browser }) => {
  await signIn(page, 'anna');
  expect((await page.request.post('/instance/users', { form: { name: 'Dora', password: 'doras first password' } })).ok()).toBe(true);
  expect((await page.request.post('/api/households/1/members', { data: { login: 'Dora', role: 'member' } })).ok()).toBe(true);
  const context = await browser.newContext({ locale: 'de-CH' });
  const dora = await context.newPage();
  await dora.goto('/login');
  await dora.getByLabel('Name').fill('Dora');
  await dora.getByLabel('Passwort', { exact: true }).fill('doras first password');
  await dora.getByRole('button', { name: 'Anmelden' }).click();
  await expect(dora.getByRole('heading', { name: 'Einkaufsliste' })).toBeVisible();

  await dora.goto('/#/settings/account');
  await dora.getByRole('button', { name: 'Passwort ändern' }).click();
  const sheet = dora.locator('dialog.sheet');
  await sheet.getByLabel('Aktuelles Passwort').fill('doras first password');
  await sheet.getByLabel('Neues Passwort').fill('short');
  await expect(sheet).toContainText('5 von mindestens 10 Zeichen');
  await sheet.getByLabel('Neues Passwort').fill('doras second password');
  await sheet.getByRole('button', { name: 'Passwort zeigen' }).click();
  await expect(sheet.getByLabel('Neues Passwort')).toHaveAttribute('type', 'text');
  // The new password is typed twice: the button waits until both are the same.
  await sheet.getByLabel('Passwort wiederholen').fill('doras second pasword');
  await expect(sheet).toContainText('Die beiden sind noch nicht gleich');
  await expect(sheet.getByRole('button', { name: 'Ändern' })).toBeDisabled();
  await sheet.getByLabel('Passwort wiederholen').fill('doras second password');
  await expect(sheet).toContainText('Beide sind gleich');
  await sheet.getByRole('button', { name: 'Ändern' }).click();
  await expect(sheet).toHaveCount(0);

  // Signed out, the phone greets her and asks only for her password.
  await context.clearCookies({ name: 'session' });
  await dora.goto('/login');
  await expect(dora.getByRole('heading', { name: 'Willkommen zurück, Dora' })).toBeVisible();
  await dora.getByLabel('Passwort', { exact: true }).fill('doras second password');
  await dora.getByRole('button', { name: 'Anmelden' }).click();
  await expect(dora.getByRole('heading', { name: 'Einkaufsliste' })).toBeVisible();

  // She leaves, so that the tests after this one find the household as the seed has it.
  const { id } = await (await dora.request.get('/api/me')).json();
  expect((await dora.request.delete(`/api/households/1/members/${id}`)).ok()).toBe(true);
  await context.close();
});
