import { expect, test } from '@playwright/test';

import { item, sent, signIn } from './helpers.js';

test.beforeEach(({ page }) => signIn(page, 'anna'));
test.afterEach(({ page }) => sent(page));

// openSettings opens the stores and their aisles, and waits for them: the settings load the members first, and until
// then the list and its store buttons show.
async function openSettings(page) {
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: /^Geschäfte und Gänge/ }).click();
  await expect(page.getByRole('heading', { name: 'Geschäfte und Gänge' })).toBeVisible();
}

test('a store shows its aisles in order and done shopping takes what was checked off there', async ({ page }) => {
  await page.getByRole('button', { name: 'Coop' }).click();
  // The title stays the list's; the store shows in its button.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einkaufsliste');
  await expect(page.getByRole('button', { name: 'Coop' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.group h2')).toHaveText(['Obst & Gemüse', 'Milchprodukte & Eier', 'Fleisch & Fisch', 'Vorrat', 'Getränke', 'Haushalt']);
  await expect(item(page, 'Oat drink')).toBeVisible();
  await expect(item(page, 'Tea lights')).toHaveCount(0);

  await page.getByRole('button', { name: 'Abhaken: Red onions' }).click();
  await expect(item(page, 'Red onions')).toHaveClass(/checked/);
  await page.getByRole('button', { name: /Einkauf beenden/ }).click();
  // The sheet says what the trip was, and closes with Done.
  const trip = page.getByRole('dialog', { name: 'Einkauf bei Coop' });
  await expect(trip).toContainText('Red onions');
  await trip.getByRole('button', { name: 'Fertig' }).click();
  await expect(trip).toHaveCount(0);
  await expect(item(page, 'Red onions')).toHaveCount(0);
  await expect(item(page, 'Tomatoes')).toHaveCount(0);

  // The view is remembered.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Coop' })).toHaveAttribute('aria-pressed', 'true');
});

test('quick add reads the amount and the note, with the field across the screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const field = page.getByRole('searchbox', { name: 'Produkt suchen' });
  await expect(field).toBeFocused();
  // The add screen once took the round add button's look and squeezed everything into a 64 px circle.
  expect((await field.boundingBox()).width).toBeGreaterThan(250);

  // The keyboard once went away while typing: the field was built anew when the line for a new product came or went.
  await page.keyboard.type('Lemons');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Lemons');

  await field.fill('3 lemons unwaxed');
  await expect(page.locator('.quick .name')).toHaveText(['Lemons']);
  await field.press('Enter');
  await expect(page.locator('.toast')).toHaveText('Hinzugefügt: Lemons (3)');
  await expect(field).toHaveValue('');
  await expect(page.locator('body')).not.toContainText('false');


  // The fields below the product take the amount and the note too, and a suggestion's name fills the product in.
  await field.fill('Moz');
  await page.locator('.quick .name', { hasText: 'Mozzarella' }).click();
  await expect(field).toHaveValue('Mozzarella');
  await page.getByRole('textbox', { name: 'Menge' }).fill('2');
  await page.getByRole('textbox', { name: 'Notiz' }).fill('Büffel');
  await field.press('Enter');
  await expect(page.locator('.toast')).toHaveText('Hinzugefügt: Mozzarella (2)');
  await expect(page.getByRole('textbox', { name: 'Menge' })).toHaveValue('');

  // The keyboard's key with nothing typed, and a tap above the sheet while typing, only put the keyboard away.
  const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
  await field.press('Enter');
  await expect(field).not.toBeFocused();
  await field.fill('Mi');
  await page.locator('.backdrop').click({ position: { x: 10, y: 10 } });
  await expect(field).not.toBeFocused();
  await expect(sheet).toBeVisible();
  await expect(field).toHaveValue('Mi');
  await field.fill('');

  await page.getByRole('button', { name: 'Fertig' }).click();
  await expect(item(page, 'Lemons')).toContainText('3 · unwaxed');
});

test('the add sheet rises by the height the keyboard had last time, and comes down when none shows', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('keyboard', '300'));
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Hinzufügen' });
  await expect(sheet).toHaveCSS('bottom', '300px');
  await expect(sheet).toHaveCSS('bottom', '0px');
  await page.getByRole('button', { name: 'Fertig' }).click();
  await expect(sheet).toHaveCount(0);
});

test('a new product gets its category and goes on the list', async ({ page }) => {
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await page.getByRole('searchbox').fill('Rüebli');
  await page.getByRole('searchbox').press('Enter');
  await page.getByRole('button', { name: 'Obst & Gemüse' }).click();
  await expect(page.locator('.toast')).toHaveText('Hinzugefügt: Rüebli');
  // What begins with a product's name may be a product of its own; the very name, however written, is not.
  await page.getByRole('searchbox').fill('Rüebli gelb');
  await expect(page.locator('.quick .name')).toHaveText(['Rüebli']);
  await expect(page.locator('.new-label')).toHaveText('Neues Produkt «Rüebli gelb»');
  await page.getByRole('searchbox').fill('ruebli');
  await expect(page.locator('.new-label')).toHaveCount(0);
  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.locator('.group', { hasText: 'Obst & Gemüse' }).locator('.items li', { hasText: 'Rüebli' })).toBeVisible();
});

test('an item saves its note at once, and its product the stores with Save', async ({ page }) => {
  await item(page, 'Mozzarella').locator('.label').click();
  const sheet = page.getByRole('dialog', { name: 'Mozzarella' });
  await sheet.getByLabel('Notiz').fill('bio');
  await sheet.getByLabel('Notiz').press('Tab');
  await expect(item(page, 'Mozzarella')).toContainText('200 g · bio');
  await sheet.getByRole('button', { name: 'Produkt bearbeiten' }).click();
  const product = page.locator('.product-sheet');
  await product.getByRole('button', { name: 'Migros' }).click();
  await expect(product.getByText('Erscheint bei Migros und unter Alle.')).toBeVisible();
  await product.getByRole('button', { name: 'Speichern' }).click();
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  await page.getByRole('button', { name: 'Coop' }).click();
  await expect(item(page, 'Mozzarella')).toHaveCount(0);
});

test("an admin moves a store's aisles", async ({ page }) => {
  await openSettings(page);
  await page.getByRole('link', { name: /^Ikea/ }).click();
  await expect(page.getByRole('heading', { name: 'Gänge bei Ikea' })).toBeVisible();
  const names = page.locator('.order .name');
  await expect(names.nth(2)).toHaveText('Getränke');
  // The handle keeps the focus, so the arrow keys move a row as far as it goes.
  await page.getByRole('button', { name: 'Getränke verschieben' }).press('ArrowUp');
  await expect(names.nth(1)).toHaveText('Getränke');
  await expect(names.nth(2)).toHaveText('Vorrat');
  await page.keyboard.press('ArrowUp');
  await expect(names.nth(0)).toHaveText('Getränke');
});

test('an admin drags an aisle by its handle', async ({ page }) => {
  await openSettings(page);
  await page.getByRole('link', { name: /^Migros/ }).click();
  await expect(page.getByRole('heading', { name: 'Gänge bei Migros' })).toBeVisible();
  const rows = page.locator('.order li');
  await expect(rows.nth(3)).toHaveText(/Fleisch & Fisch/);
  // Dragging once stopped after the first row it passed: moving the row ended the pointer capture on its handle.
  // hover waits until the handle takes the pointer: while the store's page fades in, it does not.
  await rows.nth(3).locator('.handle').hover();
  const from = await rows.nth(3).locator('.handle').boundingBox();
  const to = await rows.nth(0).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + from.width / 2, from.y + ((to.y + 5 - from.y) * i) / 10);
  const saved = page.waitForResponse((r) => r.url().endsWith('/ops') && r.ok());
  await page.mouse.up();
  await saved;
  await expect(page.locator('.order .name').first()).toHaveText('Fleisch & Fisch');
  await page.reload();
  await expect(page.locator('.order .name').first()).toHaveText('Fleisch & Fisch');
});

test('categories are ordered, renamed and marked as usually at home on one page', async ({ page }) => {
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: /^Kategorien/ }).click();
  const names = page.locator('.order .name');
  await expect(names.nth(6)).toHaveValue('Getränke');
  await page.getByRole('button', { name: 'Getränke verschieben' }).press('ArrowUp');
  await expect(names.nth(5)).toHaveValue('Getränke');
  const staple = page.getByRole('button', { name: 'Meist zuhause: Getränke' });
  await expect(staple).toHaveAttribute('aria-pressed', 'false');
  await staple.click();
  await expect(staple).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(names.nth(5)).toHaveValue('Getränke');
  await expect(staple).toHaveAttribute('aria-pressed', 'true');
});

test('done shopping and a removed item are taken back from the toast', async ({ page }) => {
  await page.getByRole('button', { name: 'Abhaken: Tea lights' }).click();
  await page.getByRole('button', { name: /Einkauf beenden/ }).click();
  await expect(item(page, 'Tea lights')).toHaveClass(/checked/);
  // Under "Alle" the sheet asks where the trip was to, and shows what the store's prices make of it.
  const trip = page.getByRole('dialog', { name: /^Einkauf/ });
  await expect(trip.locator('.receipt-line', { hasText: 'Tea lights' }).locator('.total')).toHaveCount(0);
  await trip.getByRole('button', { name: 'Ikea' }).click();
  await expect(page.getByRole('dialog', { name: 'Einkauf bei Ikea' }).locator('.receipt-line', { hasText: 'Tea lights' })).toContainText(/3[.,]95/);
  await trip.getByRole('button', { name: 'Weiter einkaufen' }).click();
  await expect(item(page, 'Tea lights')).toHaveClass(/checked/);
  // A tap beside the sheet takes the trip back too.
  await page.getByRole('button', { name: /Einkauf beenden/ }).click();
  await expect(item(page, 'Tea lights')).toHaveClass(/checked/);
  await page.locator('.backdrop').click({ position: { x: 10, y: 10 } });
  await expect(item(page, 'Tea lights')).toHaveClass(/checked/);

  await item(page, 'Tea lights').locator('.label').click();
  await page.getByRole('dialog', { name: 'Tea lights' }).getByRole('button', { name: 'Von der Liste entfernen' }).click();
  await expect(item(page, 'Tea lights')).toHaveCount(0);
  await expect(page.locator('.toast span')).toHaveText('Tea lights entfernt');
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(item(page, 'Tea lights')).toBeVisible();
  // Taken back before it left the phone, so the server never had it: after a reload it is still there.
  await page.reload();
  await expect(item(page, 'Tea lights')).toBeVisible();
});

test('a row pushed to the left shows Remove, and a tap on the row puts it back', async ({ page }) => {
  const row = item(page, 'Dish soap');
  const swipe = async () => {
    // hover waits until the row takes the pointer: while a new screen fades in, it does not.
    await row.hover();
    const box = await row.boundingBox();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 150, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
  };
  await swipe();
  await expect(row).toHaveClass(/open/);
  await row.locator('.label').click();
  await expect(row).not.toHaveClass(/open/);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Dish soap');
  await swipe();
  await page.getByRole('button', { name: 'Entfernen: Dish soap' }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
});

test('left-handed, the circle leads the row and Remove comes out from the left', async ({ page }) => {
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: /Sprache, Darstellung/ }).click();
  await page.getByRole('switch', { name: 'Linkshändig' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-hand', 'left');
  // The hand goes with the user, so the tests after this one get theirs back.
  await page.request.put('/api/me', { data: { left_handed: false } });
  await page.goto('/#/');
  const row = item(page, 'Tea lights');
  await row.hover();
  const box = await row.boundingBox();
  expect((await row.locator('.check').boundingBox()).x).toBeLessThan(box.x + 10);
  expect((await page.getByRole('button', { name: 'Hinzufügen', exact: true }).boundingBox()).x).toBeLessThan(100);
  // The menu comes to the left as well, with the list's tab outermost.
  expect((await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('link', { name: 'Einkaufsliste' }).boundingBox()).x).toBeLessThan(60);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(row).toHaveClass(/open/);
  await page.getByRole('button', { name: 'Entfernen: Tea lights' }).click();
  await expect(row).toHaveCount(0);
});

test('an instance admin in no household finds the instance page', async ({ page }) => {
  await page.goto('/instance');
  await page.getByRole('link', { name: 'Benutzer hinzufügen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Benutzer hinzufügen' });
  await sheet.getByLabel('Name').fill('Clara');
  await sheet.getByLabel('Passwort', { exact: true }).fill('clara-admin');
  await sheet.getByLabel('Instanz-Admin').check();
  await sheet.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(page.getByRole('link', { name: /Clara/ })).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Name').fill('Clara');
  await page.getByLabel('Passwort', { exact: true }).fill('clara-admin');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByText('Du bist noch in keinem Haushalt.')).toBeVisible();
  await page.getByRole('link', { name: 'Instanz' }).click();
  await expect(page.getByRole('heading', { name: 'Instanz' })).toBeVisible();
});

test('the gear opens the settings, whose sheet switches households', async ({ page }) => {
  await expect(page.locator('.household-name')).toHaveText('Smith');
  expect(await page.locator('nav.tabs a').evaluateAll((as) => as.map((a) => a.getAttribute('aria-label')))).toEqual(['Rezepte', 'Plan', 'Einkaufsliste']);
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Wechseln' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Haushalte' })).toBeVisible();
  await expect(sheet.locator('li[aria-current]')).toContainText('Smith');
  await sheet.getByRole('button', { name: /^Smith/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Einstellungen', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Instanz' }).click();
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await expect(page.getByRole('heading', { name: 'Einstellungen', level: 1 })).toBeVisible();
});

test('the accent is chosen per household and the appearance per device, and both are kept', async ({ page }) => {
  const accent = async () => (await (await page.request.get('/api/me')).json()).households[0].accent;
  await page.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('radio', { name: 'Blau' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'blue');
  await expect(page.getByRole('radio', { name: 'Blau' })).toHaveAttribute('aria-checked', 'true');
  await page.getByLabel('Eigene Farbe').fill('#0b6e4f');
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'custom');
  await expect(page.locator('html')).toHaveCSS('--accent', '#0b6e4f');
  await expect(page.locator('html')).toHaveCSS('--on-accent', '#fff');
  await expect.poll(accent).toBe('#0b6e4f');
  await page.getByRole('link', { name: /Sprache, Darstellung/ }).click();
  await page.getByRole('radio', { name: 'Hell' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'custom');
  // The accent is kept on the server, so the tests after this one get yellow back.
  await page.request.put('/api/households/1/accent', { data: { accent: 'yellow' } });
});

test('a store gets an aisle only it has, which the other stores do not show', async ({ page }) => {
  await openSettings(page);
  await page.getByRole('link', { name: /^Ikea/ }).click();
  await page.getByRole('textbox', { name: 'Gang hinzufügen, den nur Ikea hat' }).fill('Markthalle');
  await page.getByRole('textbox', { name: 'Gang hinzufügen, den nur Ikea hat' }).press('Enter');
  // The store's own aisle is renamed in its row and has a bin; the household's categories have neither.
  await expect(page.locator('.order li').last().getByRole('textbox')).toHaveValue('Markthalle');
  await expect(page.locator('.order').getByRole('textbox')).toHaveCount(1);
  await expect(page.locator('.order').getByRole('button', { name: /löschen$/ })).toHaveCount(1);
  await page.goBack();
  await page.getByRole('link', { name: /^Migros/ }).click();
  await expect(page.getByRole('heading', { name: 'Gänge bei Migros' })).toBeVisible();
  await expect(page.locator('.order')).not.toContainText('Markthalle');
  // A new product is offered the aisle in its store's view only.
  await page.goto('/#/');
  for (const [store, n] of [['Ikea', 1], ['Migros', 0]]) {
    await page.getByRole('button', { name: store, exact: true }).click();
    await page.getByRole('button', { name: 'Hinzufügen' }).click();
    await page.getByRole('searchbox').fill('Kerzenständer');
    await expect(page.getByRole('group', { name: 'Kategorie' }).getByRole('button', { name: 'Haushalt' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Kategorie' }).getByRole('button', { name: 'Markthalle' })).toHaveCount(n);
    await page.getByRole('button', { name: 'Fertig' }).click();
  }
});

test("a store hides the household's categories it does not have, from its view only", async ({ page }) => {
  const fruit = async (shown) => {
    await openSettings(page);
    await page.getByRole('link', { name: /^Ikea/ }).click();
    await page.getByRole('button', { name: 'Obst & Gemüse bei Ikea' }).click();
    await expect(page.getByRole('button', { name: 'Obst & Gemüse bei Ikea' })).toHaveAttribute('aria-pressed', String(shown));
    await page.goto('/#/');
  };
  await fruit(false);
  await page.getByRole('button', { name: 'Ikea', exact: true }).click();
  await expect(item(page, 'Flour')).toBeVisible();
  await expect(item(page, 'Cucumber')).toHaveCount(0);
  await page.getByRole('button', { name: 'Migros', exact: true }).click();
  await expect(item(page, 'Cucumber')).toBeVisible();
  // Shown again, so that the tests after this one find the seed's Ikea.
  await fruit(true);
  await page.getByRole('button', { name: 'Ikea', exact: true }).click();
  await expect(item(page, 'Cucumber')).toBeVisible();
});

test("an admin renames a store in its title and deletes it with the bin, which the toast takes back", async ({ page }) => {
  await openSettings(page);
  await page.getByRole('link', { name: /^Ikea/ }).click();
  // A name another store has is refused, and the field goes back to the store's.
  await page.getByRole('textbox', { name: 'Name von Ikea' }).fill('migros');
  await page.getByRole('textbox', { name: 'Name von Ikea' }).press('Enter');
  await expect(page.getByRole('alert')).toContainText('Ein Geschäft mit diesem Namen gibt es schon.');
  await expect(page.getByRole('textbox', { name: 'Name von Ikea' })).toHaveValue('Ikea');
  await page.getByRole('textbox', { name: 'Name von Ikea' }).fill('Ikea Dietlikon');
  await page.getByRole('textbox', { name: 'Name von Ikea' }).press('Enter');
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Geschäfte und Gänge' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Ikea Dietlikon/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await page.getByRole('link', { name: /^Ikea Dietlikon/ }).click();
  await page.getByRole('textbox', { name: 'Name von Ikea Dietlikon' }).fill('Ikea');
  await page.getByRole('textbox', { name: 'Name von Ikea Dietlikon' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Name von Ikea' })).toBeVisible();
});

test('a new product is made on the products page, named by the search', async ({ page }) => {
  await page.goto('/#/settings/products');
  await page.getByRole('searchbox', { name: 'Produkte suchen' }).fill('Kichererbsen');
  await page.getByRole('button', { name: 'Neues Produkt' }).click();
  const sheet = page.locator('.product-sheet');
  await expect(sheet.getByLabel('Name')).toHaveValue('Kichererbsen');
  // A name another product has is refused.
  await sheet.getByLabel('Name').fill('flour');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Name').fill('Kichererbsen');
  // Its category is chosen: none is taken for it.
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('combobox', { name: 'Kategorie', exact: true }).selectOption({ label: 'Vorrat' });
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.rows').getByRole('button', { name: /^Kichererbsen Vorrat/ })).toBeVisible();
});

test('the view of a store that is gone is that of all stores, and checks off', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('view:1', '00000000-0000-0000-0000-000000000000'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Alle', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Abhaken: Mozzarella', exact: true }).click();
  await sent(page);
  // The server once refused the item for the store it named.
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.reload();
  await expect(item(page, 'Mozzarella')).toHaveClass(/checked/);
  await page.getByRole('button', { name: 'Nicht mehr abhaken: Mozzarella' }).click();
});

test('one toast takes back all that was removed while it could be', async ({ page }) => {
  for (const name of ['Rüebli', 'Lemons']) {
    await item(page, name).locator('.label').click();
    await page.getByRole('dialog', { name }).getByRole('button', { name: 'Von der Liste entfernen' }).click();
    await expect(item(page, name)).toHaveCount(0);
  }
  await expect(page.locator('.toast span')).toHaveText('Lemons entfernt');
  await page.locator('.toast').getByRole('button', { name: 'Alle 2 rückgängig' }).click();
  await expect(item(page, 'Rüebli')).toBeVisible();
  await expect(item(page, 'Lemons')).toBeVisible();
});
