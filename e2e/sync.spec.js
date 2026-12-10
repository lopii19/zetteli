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

// Whether the list shows an item as checked off, and the circle that checks it off or takes that back.
const checked = (page, name) => item(page, name).evaluate((li) => li.classList.contains('checked'));
const circle = (page, name) => item(page, name).locator('button.check');

test('checking an item off does not wait for the toast that takes another one\'s removal back', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  await expect(item(ben.page, 'Eggs')).toHaveCount(1);
  const was = await checked(ben.page, 'Chives');
  await item(anna.page, 'Eggs').locator('button.label').click();
  await anna.page.getByRole('button', { name: 'Von der Liste entfernen' }).click();
  await circle(anna.page, 'Chives').click();
  await expect.poll(() => checked(ben.page, 'Chives')).toBe(!was);
  // The removal is still Anna's to take back, and what is held back is not said to be on its way.
  await expect(item(ben.page, 'Eggs')).toHaveCount(1);
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live/);
  await anna.page.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(item(anna.page, 'Eggs')).toHaveCount(1);
});

test('what is typed for a price stays when another phone changes the list', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  await item(anna.page, 'Flour').locator('button.label').click();
  await anna.page.getByLabel('Preis', { exact: true }).fill('2.45');
  await anna.page.getByLabel('Packung', { exact: true }).fill('500');
  await anna.page.locator('#note').focus();
  await circle(ben.page, 'Chives').click();
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Von einem anderen Telefon aktualisiert/);
  await expect(anna.page.getByLabel('Preis', { exact: true })).toHaveValue('2.45');
  await expect(anna.page.getByLabel('Packung', { exact: true })).toHaveValue('500');
});

test('two tabs of the app keep what each changed offline', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live/);
  const tab = await anna.context.newPage();
  await tab.goto('/');
  await expect(tab.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live/);
  const [chives, cucumber] = [await checked(ben.page, 'Chives'), await checked(ben.page, 'Cucumber')];
  await anna.context.setOffline(true);
  await circle(anna.page, 'Chives').click();
  await circle(tab, 'Cucumber').click();
  // Each tab shows what the other changed, and whichever is opened next has both changes to send.
  await expect(tab.getByRole('status', { name: 'Verbindung' })).toHaveText(/2 Änderungen warten/);
  await expect.poll(() => checked(tab, 'Chives')).toBe(!chives);
  await anna.page.reload();
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/2 Änderungen warten/);
  await anna.context.setOffline(false);
  await expect.poll(() => checked(ben.page, 'Chives')).toBe(!chives);
  await expect.poll(() => checked(ben.page, 'Cucumber')).toBe(!cucumber);
});

test('going back closes the sheet that is open and leaves the screen', async ({ page }) => {
  await signIn(page, 'anna');
  await page.goto('/#/plan');
  await page.getByRole('link', { name: 'Einkaufsliste' }).click();
  await item(page, 'Flour').locator('button.label').click();
  const sheet = page.getByRole('dialog', { name: 'Flour' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Produkt bearbeiten' }).click();
  const product = page.locator('dialog[open]');
  await expect(product).toBeVisible();
  await page.goBack();
  await expect(product).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Einkaufsliste' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Plan', exact: true })).toBeVisible();
});

test('a back pill goes back instead of opening the screen before a second time, and the screen is where it was left', async ({ page }) => {
  await signIn(page, 'anna');
  await page.goto('/#/recipes');
  await expect(page.getByRole('heading', { name: 'Rezepte' })).toBeVisible();
  const recipe = page.locator('a[href^="#/recipe/"]').last();
  await recipe.scrollIntoViewIfNeeded();
  const at = await page.evaluate(() => scrollY);
  expect(at).toBeGreaterThan(0);
  await recipe.click();
  await page.getByRole('link', { name: 'Rezepte' }).click();
  await expect(page.getByRole('heading', { name: 'Rezepte' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(at);
  await page.goForward();
  await expect(page).toHaveURL(/#\/recipe\//);
});

test('a household renamed by its admin shows so on a member\'s open phone', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  const name = ben.page.locator('.household-name');
  await expect(name).toHaveText('Smith');
  const rename = async (to) => expect((await anna.page.request.put('/api/households/1/details', { data: { name: to, time_zone: 'Europe/Zurich' } })).ok()).toBe(true);
  await rename('Smith-Jones');
  await expect(name).toHaveText('Smith-Jones');
  await rename('Smith');
  await expect(name).toHaveText('Smith');
});

test('a change made in a household reaches the server after another one was opened', async ({ browser }) => {
  const [anna, ben] = await twoPhones(browser);
  const { id } = await (await anna.page.request.post('/api/households', { data: { name: 'Ferienhaus', accent: 'blue', currency: 'CHF', time_zone: 'Europe/Zurich' } })).json();
  await anna.page.reload();
  await expect(anna.page.getByRole('status', { name: 'Verbindung' })).toHaveText(/Live/);
  const was = await checked(ben.page, 'Cucumber');
  await anna.context.setOffline(true);
  await circle(anna.page, 'Cucumber').click();
  await anna.page.goto('/#/households');
  await anna.page.getByRole('button', { name: /^Ferienhaus/ }).click();
  await anna.context.setOffline(false);
  await expect(anna.page.locator('.household-name')).toHaveText('Ferienhaus');
  await expect.poll(() => checked(ben.page, 'Cucumber')).toBe(!was);
  // The next test's Anna starts in the household of the seed.
  expect((await anna.page.request.put(`/api/households/${id}/hidden`, { data: { hidden: true } })).ok()).toBe(true);
});
