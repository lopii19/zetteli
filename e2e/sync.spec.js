import { expect, test } from '@playwright/test';
import { item, signIn } from './helpers.js';

// The phones a test opened. They are closed after it: a phone left open keeps syncing, and enough of them slow the
// tests after it down until one runs out of time.
const opened = [];
test.afterEach(() => Promise.all(opened.splice(0).map((context) => context.close())));

// Anna and Ben, each on their own phone.
async function twoPhones(browser) {
  const phones = [];
  for (const name of ['anna', 'ben']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, name);
    phones.push({ context, page });
    opened.push(context);
  }
  return phones;
}

test('a change on one phone shows on the other at once', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  await anna.page.getByRole('button', { name: 'Abhaken: Chives' }).click();
  await expect(item(ben.page, 'Chives')).toHaveClass(/checked/);
  // For a moment, each phone says what the last exchange did.
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live · Gespeichert/);
  await expect(ben.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live · Von einem anderen Telefon aktualisiert/);
});

test('changes made offline stay through a reload and reach the other phone once back online', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live/);

  await anna.context.setOffline(true);
  await anna.page.getByRole('button', { name: 'Abhaken: Cucumber' }).click();
  await anna.page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await anna.page.getByRole('searchbox').fill('2 eggs');
  await anna.page.getByRole('searchbox').press('Enter');
  await anna.page.getByRole('button', { name: 'Fertig' }).click();
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Offline · zuletzt verbunden \d\d:\d\d · 2 Änderungen warten/);

  // The app starts without the network, from what the phone keeps.
  await anna.page.reload();
  await expect(item(anna.page, 'Cucumber')).toHaveClass(/checked/);
  await expect(item(anna.page, 'Eggs')).toContainText('2');
  await expect(item(ben.page, 'Cucumber')).not.toHaveClass(/checked/);
  await expect(item(ben.page, 'Eggs')).toHaveCount(0);

  await anna.context.setOffline(false);
  await expect(item(ben.page, 'Cucumber')).toHaveClass(/checked/);
  await expect(item(ben.page, 'Eggs')).toContainText('2');
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live · Gespeichert/);
});

test('with the session gone, changes stay on the phone and go to the server after signing in again', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  await anna.context.clearCookies();
  await anna.page.getByRole('button', { name: 'Abhaken: Flour' }).click();
  const status = anna.page.getByRole('status', { name: 'Verbindung' });
  await expect(status).toContainText('Abgemeldet');
  await expect(item(anna.page, 'Flour')).toHaveClass(/checked/);
  // The app still starts, from the phone.
  await anna.page.reload();
  await expect(item(anna.page, 'Flour')).toHaveClass(/checked/);
  await expect(item(ben.page, 'Flour')).not.toHaveClass(/checked/);

  await status.getByRole('link', { name: 'Anmelden' }).click();
  await anna.page.getByLabel('Name').fill('anna');
  await anna.page.getByLabel('Passwort', { exact: true }).fill('anna');
  await anna.page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(item(ben.page, 'Flour')).toHaveClass(/checked/);
});

test('a change from the other phone shows while a field is being typed in, and takes nothing from it', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  await anna.page.goto('/#/plan');
  await anna.page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const field = anna.page.getByRole('searchbox', { name: 'Idee hinzufügen' });
  await field.pressSequentially('Pae');
  await ben.page.goto('/#/plan');
  await ben.page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await ben.page.getByRole('searchbox', { name: 'Idee hinzufügen' }).fill('Risotto von Ben');
  await ben.page.getByRole('searchbox', { name: 'Idee hinzufügen' }).press('Enter');
  await expect(anna.page.getByText('Risotto von Ben')).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Pae');
});
