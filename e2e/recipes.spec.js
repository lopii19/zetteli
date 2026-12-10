import { expect, test } from '@playwright/test';
import { item, sent, signIn } from './helpers.js';

test.beforeEach(({ page }) => signIn(page, 'anna'));
test.afterEach(({ page }) => sent(page));

test('an idea shows who added it, also one just added', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.locator('.entry', { hasText: 'Coq au Vin' }).getByRole('img', { name: 'Von Anna hinzugefügt' })).toHaveText('A');
  await expect(page.locator('.entry', { hasText: 'Thai place' }).getByRole('img', { name: 'Von Ben hinzugefügt' })).toHaveText('B');
  await expect(page.locator('.entry', { hasText: 'Tarte flambée' }).getByRole('img')).toHaveCount(0);
  // An idea does not say for how many it is: that is decided when it is planned.
  await expect(page.locator('.entry', { hasText: 'Coq au Vin' }).locator('.sub')).toHaveText("120 Min · Anna's recipes");
  await page.getByRole('button', { name: 'Hinzufügen' }).click();
  await page.getByRole('searchbox').fill('Fondue');
  await page.keyboard.press('Enter');
  await expect(page.locator('.entry', { hasText: 'Fondue' }).getByRole('img', { name: 'Von Anna hinzugefügt' })).toBeVisible();
});

test('a planned recipe goes on the list, turns ready once bought, and is cooked into the history', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('link', { name: /^Paella/ }).click();
  await expect(page.locator('.plan-card')).toContainText('Geplant');
  await page.getByRole('link', { name: 'Auf die Liste' }).click();

  // Six portions instead of four: 300 g rice become 450 g. The saffron's pinch is nothing to buy.
  await page.getByRole('button', { name: 'Mehr' }).click();
  await page.getByRole('button', { name: 'Mehr' }).click();
  // Rice is no product yet: the card on top asks for it first, it becomes one and is remembered for the next time.
  await expect(page.locator('.match .name')).toHaveText('rice');
  await expect(page.locator('.ingredient.open', { hasText: 'rice' })).toContainText('Zuerst oben zuordnen');
  await page.locator('.match summary').click();
  await page.locator('.match').getByRole('button', { name: 'Vorrat' }).click();
  await expect(page.locator('.match .name')).not.toHaveText('rice');
  await expect(page.locator('.ingredient', { hasText: 'rice' }).locator('.amount')).toHaveText('450 g');
  // The pantry is usually at home, so rice starts unchecked and is chosen by hand.
  await expect(page.locator('.ingredient', { hasText: 'rice' }).getByRole('checkbox')).not.toBeChecked();
  await page.locator('.ingredient', { hasText: 'rice' }).getByRole('checkbox').check();
  // Nothing goes on the list while an ingredient is unanswered: the rest are skipped, each by a tap.
  await expect(page.getByRole('button', { name: 'Noch 4 Zutaten offen' })).toBeDisabled();
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Überspringen' }).click();
  await page.getByRole('button', { name: /Zutaten? auf die Liste/ }).click();
  await expect(page.locator('.toast')).toContainText('auf der Liste');

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  // Rice, and onions, which the household has as "Onions".
  await expect(page.locator('.entry', { hasText: 'Paella' })).toContainText('0 von 2 gekauft');

  // Bought: the entry is ready.
  await page.getByRole('link', { name: 'Einkaufsliste' }).click();
  await expect(item(page, 'rice')).toContainText('450 g');
  await page.getByRole('button', { name: 'Abhaken: rice' }).click();
  await page.getByRole('button', { name: 'Abhaken: Onions', exact: true }).click();
  await page.getByRole('button', { name: /Einkauf beenden/ }).click();
  await expect(page.getByRole('dialog', { name: /^Einkauf/ })).toContainText('Paella');
  await expect(page.getByRole('dialog', { name: /^Einkauf/ })).toContainText('bereit zum Kochen');
  await page.getByRole('dialog', { name: /^Einkauf/ }).getByRole('button', { name: 'Fertig' }).click();
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  const ready = page.locator('section', { hasText: 'Bereit' }).locator('.entry', { hasText: 'Paella' });
  await expect(ready).toBeVisible();

  await ready.getByRole('button', { name: 'Gekocht' }).click();
  await expect(page.locator('.entry', { hasText: 'Paella' })).toHaveCount(0);
  await expect(page.locator('a[href="#/history"]')).toContainText('Zuletzt Paella');
});

test('an idea is text, or a recipe found by its name', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  // The add button opens a sheet with the field in it, as on the list.
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const field = page.getByRole('searchbox', { name: 'Idee hinzufügen' });
  await expect(field).toBeFocused();
  await field.fill('Raclette bei Oma');
  await expect(page.getByRole('button', { name: '«Raclette bei Oma» als Notiz hinzufügen' })).toBeVisible();
  await field.press('Enter');
  await expect(page.locator('.entry', { hasText: 'Raclette bei Oma' })).toContainText('Notiz');
  await field.fill('pizz');
  await page.getByRole('button', { name: 'In den Plan: Pizza' }).click();
  await expect(page.locator('.entry', { hasText: 'Pizza' })).toContainText("Anna's recipes");
  // A recipe in the plan is not offered a second time.
  await expect(page.getByRole('button', { name: 'In den Plan: Pizza' })).toHaveCount(0);
  await page.locator('#composer').getByRole('button', { name: 'Fertig' }).click();
  await expect(page.locator('#composer')).toHaveCount(0);
});

test('the recipes screen finds a recipe by an ingredient and plans it', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('link', { name: 'Rezepte', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rezepte' })).toBeVisible();
  await expect(page.getByText('Noch keine Rezepte.')).toBeHidden();
  await page.getByRole('searchbox', { name: 'Rezepte oder Zutaten suchen' }).fill('puff pastry');
  await expect(page.locator('.recipe')).toHaveCount(1);
  await page.getByRole('button', { name: 'In den Plan: Meat pasties' }).click();
  await expect(page.locator('.recipe', { hasText: 'Meat pasties' })).toContainText('Geplant');

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.locator('.entry', { hasText: 'Meat pasties' })).toBeVisible();
});

test('a recipe goes onto the shopping list without a plan', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('link', { name: 'Rezepte', exact: true }).click();
  await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
  await page.getByRole('textbox', { name: 'Name oder Link' }).fill('Brunch');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  // A recipe without ingredients shows the field for them, a line each.
  await page.getByRole('textbox', { name: 'Zutaten' }).fill('2 sandwich bread\n1l milk\nbutter');
  await page.getByRole('textbox', { name: 'Zutaten' }).blur();
  await expect(page.locator('.screen.entry .ingredients li')).toHaveCount(3);
  // A line emptied goes.
  await page.getByRole('button', { name: 'Zutaten bearbeiten' }).click();
  await page.getByRole('textbox', { name: 'Zutaten' }).fill('2 sandwich bread\n\n1l milk');
  await page.getByRole('textbox', { name: 'Zutaten' }).blur();
  await expect(page.locator('.screen.entry .ingredients li')).toHaveCount(2);

  await page.getByRole('link', { name: 'Auf die Liste' }).click();
  await page.getByRole('button', { name: '2 Zutaten auf die Liste' }).click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Brunch');
  await page.goto('/#/');
  await expect(item(page, 'Sandwich bread')).toContainText('2');
  await expect(item(page, 'Milk')).toBeVisible();
});

test("a recipe's note is kept and shows on the recipes screen", async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('link', { name: /^Coq au Vin/ }).click();
  await page.getByRole('textbox', { name: 'Unsere Notiz' }).fill('Mit Burgunder');
  await page.getByRole('textbox', { name: 'Unsere Notiz' }).blur();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Unsere Notiz' })).toHaveValue('Mit Burgunder');
  await page.goto('/#/recipes');
  await expect(page.locator('.recipe', { hasText: 'Coq au Vin' })).toContainText('mit Notiz');
});

test('staples are restocked from a screen the add sheet leads to', async ({ page }) => {
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await page.getByRole('link', { name: /^Grundvorrat auffüllen/ }).click();
  await page.getByRole('checkbox', { name: 'Salt' }).check();
  await page.getByRole('button', { name: '1 auf die Liste' }).click();
  await expect(page.getByRole('heading', { name: 'Einkaufsliste' })).toBeVisible();
  await expect(item(page, 'Salt')).toBeVisible();
});

test.describe(() => {
  // Requests through the service worker can't be answered by the test.
  test.use({ serviceWorkers: 'block' });

  test("a recipe site's address on the plan offers all its recipes, or the address as a link", async ({ page }) => {
    // The server reads recipe sites, which this test has none of: it answers for one.
    await page.route('**/api/households/*/recipes', (r) => r.fulfill({ status: 422, json: { error: 'error.no_recipe' } }));
    await page.route((u) => u.pathname.endsWith('/sources/books'), (r) => r.fulfill({ json: { books: ['Claras Rezepte', 'Davids Rezepte'] } }));
    let added;
    await page.route('**/api/households/*/sources', (r) => {
      added = r.request().postDataJSON().url;
      return r.fulfill({ status: 201, json: { id: 'new' } });
    });

    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Idee hinzufügen' }).fill('https://recipes.example.org/');
    await page.getByRole('searchbox', { name: 'Idee hinzufügen' }).press('Enter');
    // The plan opens the recipes screen's sheet, with the address in it.
    await expect(page.locator('.new-recipe .preview')).toContainText('recipes.example.org hat 2 Bücher: Claras Rezepte, Davids Rezepte.');
    await page.getByRole('button', { name: 'Alle Rezepte hinzufügen' }).click();
    await expect.poll(() => added).toBe('https://recipes.example.org/');
    // The sheet sinks before it is gone.
    await expect(page.locator('.new-recipe')).toHaveCount(0);
    await expect(page.locator('.entry', { hasText: 'recipes.example.org' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Idee hinzufügen' }).fill('https://recipes.example.org/');
    await page.getByRole('searchbox', { name: 'Idee hinzufügen' }).press('Enter');
    await page.getByRole('button', { name: 'Als Link planen' }).click();
    await expect(page.locator('.entry', { hasText: 'recipes.example.org' })).toContainText('Link');
  });

  test('a link in the new recipe sheet shows its recipe, which is kept in the folder chosen and planned', async ({ page }) => {
    // The server reads the recipe from its site, which the test has none of: it answers with Paella of the seed.
    const { recipes } = await (await page.request.get('/api/households/1/changes')).json();
    const paella = recipes.find((r) => r.name === 'Paella');
    await page.route('**/api/households/*/recipes', (r) => r.fulfill({ status: 201, json: { id: paella.id, created: false } }));

    await page.goto('/#/recipes');
    await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
    await page.getByRole('textbox', { name: 'Name oder Link' }).fill('https://www.chefkoch.de/rezepte/1/paella.html');
    await expect(page.locator('.preview')).toContainText('Schon bei den Rezepten');
    await expect(page.locator('.preview').getByRole('textbox', { name: 'Name' })).toHaveValue('Paella');
    // The seed's Paella has ingredients and no steps, which the sheet says.
    await expect(page.locator('.new-recipe')).toContainText('Es wurden keine Schritte gefunden.');
    await page.locator('.new-recipe').getByRole('button', { name: 'Neuer Ordner' }).click();
    await page.locator('dialog.sheet').last().getByLabel('Name').fill('Spanien');
    await page.locator('dialog.sheet').last().getByRole('button', { name: 'Hinzufügen' }).click();
    await expect(page.locator('.new-recipe').getByRole('button', { name: 'Spanien' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Speichern und planen' }).click();
    await expect(page.locator('.new-recipe')).toHaveCount(0);

    await page.getByRole('button', { name: 'Spanien' }).click();
    await expect(page.locator('.recipe')).toHaveText([/Paella.*Geplant/]);
  });

  test('a name typed in place of a link is a recipe of its own, without what the link brought', async ({ page }) => {
    const { recipes } = await (await page.request.get('/api/households/1/changes')).json();
    const loose = recipes.find((r) => r.url && !r.folder_id);
    const site = new URL(loose.url).hostname.replace(/^www\./, '');
    await page.route('**/api/households/*/recipes', (r) => r.fulfill({ status: 201, json: { id: loose.id, created: false } }));
    const sheet = page.locator('.new-recipe');
    await page.goto('/#/recipes');
    await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
    await page.getByRole('textbox', { name: 'Name oder Link' }).fill(loose.url);
    await expect(sheet.getByRole('button', { name: site })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('textbox', { name: 'Name oder Link' }).fill('Sonntagsbraten');
    await expect(sheet.locator('.preview')).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: site })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Sonntagsbraten');
    await expect(page.locator('.chips').getByRole('button', { name: site })).toHaveCount(0);
    await page.getByRole('button', { name: 'Löschen' }).click();
  });

  test("a link's recipe is renamed in the sheet and goes into a folder named after its site, which the next sheet offers", async ({ page }) => {
    const { recipes } = await (await page.request.get('/api/households/1/changes')).json();
    const paella = recipes.find((r) => r.name === 'Paella');
    const loose = recipes.find((r) => r.url && !r.folder_id);
    const site = new URL(loose.url).hostname.replace(/^www\./, '');
    let answer = loose;
    await page.route('**/api/households/*/recipes', (r) => r.fulfill({ status: 201, json: { id: answer.id, created: false } }));
    const sheet = page.locator('.new-recipe');
    const open = async (recipe) => {
      answer = recipe;
      await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
      await page.getByRole('textbox', { name: 'Name oder Link' }).fill(recipe.url);
      await expect(page.locator('.preview')).toContainText('Schon bei den Rezepten');
    };

    // A recipe in no folder goes into its site's, which is then a folder like any other.
    await page.goto('/#/recipes');
    await open(loose);
    await expect(sheet.getByRole('button', { name: site })).toHaveAttribute('aria-pressed', 'true');
    await sheet.getByRole('button', { name: 'Speichern', exact: true }).click();
    await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
    await expect(sheet.getByRole('button', { name: site })).toHaveAttribute('aria-pressed', 'false');

    // A folder named in the sheet is made only when the recipe is kept.
    await sheet.getByRole('button', { name: 'Neuer Ordner' }).click();
    await page.locator('dialog.sheet').last().getByLabel('Name').fill('Verworfen');
    await page.locator('dialog.sheet').last().getByRole('button', { name: 'Hinzufügen' }).click();
    await expect(sheet.getByRole('button', { name: 'Verworfen' })).toHaveAttribute('aria-pressed', 'true');
    await sheet.getByRole('button', { name: 'Abbrechen' }).click();
    await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
    await expect(sheet.getByRole('button', { name: site })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Verworfen' })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Abbrechen' }).click();

    // The name is changed before the recipe is kept; the other tests know it as Paella, so it is changed back.
    for (const name of ['Paella Valenciana', 'Paella']) {
      await open(paella);
      await page.locator('.preview').getByRole('textbox', { name: 'Name' }).fill(name);
      await sheet.getByRole('button', { name: 'Speichern', exact: true }).click();
      await expect(page.locator('.recipe .name', { hasText: name }).first()).toHaveText(name);
    }
  });

  test('a link without ingredients, such as a TikTok that names none, says so and is planned as a link', async ({ page }) => {
    await page.route('**/api/households/*/recipes', (r) => r.fulfill({ status: 422, json: { error: 'error.no_ingredients' } }));

    await page.goto('/#/recipes');
    await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
    await page.getByRole('textbox', { name: 'Name oder Link' }).fill('https://vm.tiktok.com/abc/');
    await expect(page.locator('.preview')).toContainText('Dort wurden keine Zutaten gefunden.');
    await expect(page.locator('.new-recipe .folders')).toBeHidden();
    await page.getByRole('button', { name: 'Als Link planen' }).click();
    await page.getByRole('link', { name: 'Plan', exact: true }).click();
    await expect(page.locator('.entry', { hasText: 'vm.tiktok.com' })).toContainText('Link');
  });
});

test('a plan entry shows its one next step: an idea is planned, a planned one waits', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  // Nothing is ready, so nothing is cooked from the plan; a note has no ingredients to put on the list, and is said to be ready.
  await expect(page.getByRole('button', { name: /^Gekocht:/ })).toHaveCount(0);
  await expect(page.locator('.entry', { hasText: 'Tarte flambée' }).locator('.actions > *')).toHaveCount(0);
  await expect(page.locator('.entry', { hasText: 'The curry' }).locator('.actions > *')).toHaveText(['Bereit']);
  await page.getByRole('link', { name: 'Auf die Liste: Coq au Vin' }).click();
  await expect(page.getByRole('heading', { name: 'Coq au Vin' })).toBeVisible();

  // With everything at home, there is nothing to buy: the idea is ready to cook.
  for (const box of await page.getByRole('checkbox', { checked: true }).all()) await box.uncheck();
  await page.getByRole('button', { name: 'Als bereit markieren' }).click();
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.locator('section', { hasText: 'Bereit' }).locator('.entry', { hasText: 'Coq au Vin' })).toBeVisible();
});

test('a cooked meal is planned again or taken out of the history', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('link', { name: /^Gekocht/ }).click();
  await page.getByRole('button', { name: 'Wieder planen: Potato gratin' }).click();
  await page.goto('/#/plan');
  await expect(page.locator('.entry', { hasText: 'Potato gratin' })).toBeVisible();
  await page.goto('/#/history');
  const row = page.locator('.history-list li', { hasText: 'Beef Stroganoff' });
  await row.hover();
  const box = await row.boundingBox();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 150, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(row).toHaveClass(/open/);
  await page.getByRole('button', { name: 'Aus dem Verlauf entfernen: Beef Stroganoff' }).click();
  await expect(page.locator('.history-list li', { hasText: 'Beef Stroganoff' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.history-list li', { hasText: 'Beef Stroganoff' })).toHaveCount(0);
});

test('the history shows by recipe what was not cooked in a while and what most often', async ({ page }) => {
  await page.goto('/#/history');
  await page.getByRole('button', { name: 'Am häufigsten' }).click();
  const long = page.locator('section', { hasText: 'Lange nicht mehr' });
  await expect(long.locator('li')).toHaveText([/Tarte flambée.*2× · zuletzt vor 4 Wochen/]);
  const often = page.locator('section', { hasText: 'Am häufigsten' }).locator('li', { hasText: 'Potato gratin' });
  await expect(often).toContainText('1× · zuletzt');
  // The gratin is in the plan, which has a recipe once: its row says so instead of planning it again.
  await expect(often.locator('.done-mark')).toHaveText('Geplant');
  await expect(often.getByRole('button', { name: 'In den Plan: Potato gratin' })).toHaveCount(0);
});

test("a recipe's amounts show for more portions, which changes nothing in the recipe", async ({ page }) => {
  await page.goto('/#/recipes');
  await page.getByRole('link', { name: /^Tarte flambée/ }).first().click();
  const creme = page.locator('.ingredients li', { hasText: 'Crème fraîche' }).locator('.amount');
  await expect(creme).toHaveText('400 g');
  await page.getByRole('button', { name: 'Mehr', exact: true }).click();
  await expect(page.locator('.stepper .value')).toHaveText('5 tarts');
  await expect(creme).toHaveText('500 g');
  await expect(page.getByLabel('Portionen', { exact: true })).toHaveValue('4');
  await page.reload();
  await expect(creme).toHaveText('400 g');
  await expect(page.locator('.screen.entry')).not.toContainText('Hier geändert');
});

test('a recipe shows its steps, which are edited a step a line', async ({ page }) => {
  await page.goto('/#/recipes');
  await page.getByRole('link', { name: /Tarte flambée/ }).first().click();
  await expect(page.locator('.steps li')).toHaveCount(4);
  await expect(page.locator('.steps li').first()).toHaveText('Heat the oven to 250 °C with the tray inside.');
  await page.getByRole('button', { name: 'Zubereitung bearbeiten' }).click();
  await page.getByLabel('Zubereitung').fill('Teig ausrollen.\n\nBacken.');
  await page.getByLabel('Zubereitung').blur();
  await expect(page.locator('.steps li')).toHaveText(['Teig ausrollen.', 'Backen.']);
  await sent(page);
  await page.reload();
  await expect(page.locator('.steps li')).toHaveText(['Teig ausrollen.', 'Backen.']);
});

test('a recipe is read in the plan and edited in the recipes, where its time and portions are set', async ({ page }) => {
  await page.goto('/#/recipes');
  await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
  await page.getByRole('textbox', { name: 'Name oder Link' }).fill('Ofengemüse');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.getByRole('button', { name: 'In den Plan', exact: true }).click();
  await page.goto('/#/plan');
  await page.getByRole('link', { name: /^Ofengemüse/ }).click();
  await expect(page.getByRole('heading', { name: 'Ofengemüse' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Zutaten bearbeiten' })).toHaveCount(0);

  await page.getByRole('link', { name: 'In den Rezepten bearbeiten' }).click();
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Ofengemüse');
  await page.getByLabel('Zeit').fill('45');
  await page.getByLabel('Zeit').blur();
  await page.getByLabel('Portionen', { exact: true }).fill('2');
  await page.getByLabel('Portionen', { exact: true }).blur();
  await page.getByLabel('kcal').fill('640');
  await page.getByLabel('Protein').fill('22');
  await page.getByLabel('Protein').blur();
  await page.goto('/#/plan');
  await page.getByRole('link', { name: /^Ofengemüse/ }).click();
  await expect(page.locator('.facts')).toContainText('45 Min');
  await expect(page.locator('.facts .portions b')).toHaveText('2');
  await expect(page.locator('.tiles .tile')).toHaveText(['640kcal', '22 gProtein']);
});

test('deleting asks nothing, and the toast takes it back', async ({ page }) => {
  await page.goto('/#/recipes');
  await page.getByRole('button', { name: 'Neues Rezept oder Link' }).click();
  await page.getByRole('textbox', { name: 'Name oder Link' }).fill('Resteessen');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(page.locator('.toast span')).toHaveText('Resteessen gelöscht');
  await expect(page.locator('.recipe', { hasText: 'Resteessen' })).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.locator('.recipe', { hasText: 'Resteessen' })).toBeVisible();

  // Left alone, the deletion reaches the server once the toast is gone.
  await page.locator('.recipe', { hasText: 'Resteessen' }).getByRole('link').click();
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await page.waitForResponse((r) => r.url().endsWith('/ops') && r.ok());
  await page.reload();
  await expect(page.locator('.recipe', { hasText: 'Resteessen' })).toHaveCount(0);
});

test('a recipe goes into a folder made in the settings, which are renamed and deleted there', async ({ page }) => {
  await page.goto('/#/settings/recipes');
  await page.getByRole('button', { name: 'Neuer Ordner' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Gäste');
  await page.getByRole('dialog').getByRole('button', { name: 'Hinzufügen' }).click();

  await page.goto('/#/recipes');
  await page.getByRole('link', { name: /^Paella/ }).click();
  await page.getByRole('group', { name: 'Ordner' }).getByRole('button', { name: 'Gäste' }).click();
  await expect(page.getByRole('button', { name: 'Gäste' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Rezepte', exact: true }).click();
  await page.getByRole('button', { name: 'Gäste' }).click();
  await expect(page.locator('.recipe')).toHaveText([/Paella/]);

  await page.goto('/#/settings/recipes');
  const folder = page.locator('li', { has: page.getByRole('textbox', { name: 'Name von Gäste' }) });
  await expect(folder).toContainText('1 Rezept');
  await page.getByRole('textbox', { name: 'Name von Gäste' }).fill('Besuch');
  await page.getByRole('textbox', { name: 'Name von Gäste' }).blur();
  await expect(page.getByRole('textbox', { name: 'Name von Besuch' })).toHaveValue('Besuch');
  await page.getByRole('button', { name: 'Besuch löschen' }).click();
  await expect(page.getByRole('textbox', { name: 'Name von Besuch' })).toHaveCount(0);

  await page.goto('/#/recipes');
  await page.getByRole('button', { name: "Anna's recipes" }).click();
  await expect(page.locator('.recipe', { hasText: 'Paella' })).toBeVisible();
});

test("a planned entry's day is chosen by tapping it", async ({ page }) => {
  await page.goto('/#/plan');
  await page.getByLabel('Datum: Tarte flambée').fill('2026-12-10');
  await expect(page.locator('.entry', { hasText: 'Tarte flambée' }).locator('.when')).toContainText('10');
  await page.reload();
  await expect(page.locator('.entry', { hasText: 'Tarte flambée' }).locator('.when')).toContainText('10');

  // A day chosen for an idea plans it.
  await page.getByRole('link', { name: /^The curry/ }).click();
  await page.getByLabel('Datum: The curry from that Thai place').fill('2026-12-11');
  await expect(page.locator('.plan-card')).toContainText('Geplant');
  await page.getByRole('link', { name: 'Plan' }).click();
  await expect(page.locator('section', { hasText: 'Geplant' }).locator('.entry', { hasText: 'The curry' }).locator('.when')).toContainText('11');
  // The other tests know it as an idea.
  await page.getByRole('link', { name: /^The curry/ }).click();
  await page.getByRole('button', { name: 'Zurück zur Idee' }).click();
});

test('a plan row pushed to the left shows Remove, which takes it out of the plan', async ({ page }) => {
  await page.goto('/#/plan');
  const row = page.locator('.entry', { hasText: 'The curry' });
  // hover waits until the row takes the pointer: while a new screen fades in, it does not.
  await row.hover();
  const box = await row.boundingBox();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 150, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(row).toHaveClass(/open/);
  await row.getByRole('button', { name: /^Entfernen: The curry/ }).click();
  await expect(row).toHaveCount(0);
  await sent(page);
  await page.reload();
  await expect(row).toHaveCount(0);
});

test('the days of the week that are over are greyed', async ({ page }) => {
  await page.goto('/#/plan');
  const before = (new Date().getDay() + 6) % 7;
  await expect(page.locator('.week li.past')).toHaveCount(before);
});

test("a site's recipe is edited in place, its lines too", async ({ page }) => {
  await page.goto('/#/recipes');
  await page.getByRole('link', { name: /^Pizza/ }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Pizza Margherita');
  await page.getByRole('textbox', { name: 'Name', exact: true }).blur();
  await page.getByRole('button', { name: 'Zutaten bearbeiten' }).click();
  const lines = page.getByRole('textbox', { name: 'Zutaten' });
  await lines.fill(`${await lines.inputValue()}\n20 g Basilikum`);
  await lines.blur();
  // The server has the changes before the page loads again.
  await sent(page);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Pizza Margherita');
  await expect(page.locator('.screen.entry .ingredients li', { hasText: 'Basilikum' })).toContainText('20 g');
});

test('a recipe shows what it costs per portion on its page, and on the plan only as an idea', async ({ page }) => {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  // The plan says for how many a planned recipe is, not what it costs.
  await expect(page.locator('.entry', { hasText: 'Tarte flambée' }).locator('.sub')).toHaveText('4 tarts · 45 Min');
  await page.getByRole('link', { name: /^Tarte flambée/ }).click();
  await expect(page.locator('.facts')).toContainText(/Kosten pro Portion\s*ca\. /);
  await expect(page.locator('.ingredients .tag', { hasText: 'kein Preis' }).first()).toBeVisible();
  await expect(page.locator('.ingredients li', { hasText: 'Crème fraîche' }).locator('.line-cost')).toHaveText(/5[.,]20/);
});

test('a day of the week plans an idea on it', async ({ page }) => {
  await page.goto('/#/plan');
  // Thursday of this week, the fourth tile.
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 3);
  await page.locator('.week li').nth(3).getByRole('button').click();
  const sheet = page.locator('.day-sheet');
  await sheet.getByRole('button', { name: /^Potato gratin .* planen$/ }).click();
  await expect(sheet.locator('.entry', { hasText: 'Potato gratin' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.locator('section', { hasText: 'Ideen' }).locator('.entry', { hasText: 'Potato gratin' })).toHaveCount(0);
  await expect(page.locator('section', { hasText: 'Geplant' }).locator('.entry', { hasText: 'Potato gratin' }).locator('.when'))
    .toContainText(String(d.getDate()));
});

test('the arrows beside the plan\'s title show another week, and Heute comes back to this one', async ({ page }) => {
  await page.goto('/#/plan');
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + 14);
  await expect(page.getByRole('button', { name: 'Heute' })).toBeDisabled();
  await page.getByRole('button', { name: 'Nächste Woche' }).click();
  await page.getByRole('button', { name: 'Nächste Woche' }).click();
  await expect(page.locator('.week li').first().locator('.dom')).toHaveText(String(monday.getDate()));
  await expect(page.locator('.week li.today')).toHaveCount(0);
  await page.getByRole('button', { name: 'Heute' }).click();
  await expect(page.locator('.week li.today')).toHaveCount(1);
});

test('a recipe of a recipe site is removed from its page in the recipes, after asking', async ({ page }) => {
  await page.goto('/#/recipes');
  await page.getByRole('link', { name: /Meat pasties/ }).first().click();
  await page.getByRole('button', { name: 'Rezept entfernen' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText("Anna's recipes");
  await sheet.getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.getByRole('heading', { name: 'Rezepte' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Meat pasties/ })).toHaveCount(0);
});

test('a planned entry removed or cooked takes its ingredients off the list, and the toast brings both back', async ({ page }) => {
  await page.goto('/#/plan');
  await page.getByRole('link', { name: /^Tarte flambée/ }).click();
  await page.getByRole('button', { name: 'Aus dem Plan entfernen' }).click();
  await expect(page.locator('.entry', { hasText: 'Tarte flambée' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Einkaufsliste' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(1);

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('link', { name: /^Tarte flambée/ }).click();
  await page.getByRole('button', { name: 'Gekocht' }).click();
  await expect(page.locator('.entry', { hasText: 'Tarte flambée' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Einkaufsliste' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(1);
});

test('a planned entry marked ready takes its ingredients off the list, and a link takes a note', async ({ page }) => {
  await page.goto('/#/plan');
  await page.getByRole('link', { name: /^Tarte flambée/ }).click();
  await page.getByRole('button', { name: 'Als bereit markieren' }).click();
  await expect(page.locator('section', { hasText: 'Bereit' }).locator('.entry', { hasText: 'Tarte flambée' })).toBeVisible();
  await page.getByRole('link', { name: 'Einkaufsliste' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(1);

  await page.goto('/#/plan');
  await page.getByRole('link', { name: /^Tarte flambée/ }).click();
  await page.getByRole('button', { name: 'Zurück zur Idee' }).click();
  await expect(page.locator('.plan-card')).toContainText('Idee');
  await page.getByRole('link', { name: 'Plan' }).click();
  await expect(page.locator('section', { hasText: 'Ideen' }).locator('.entry', { hasText: 'Tarte flambée' })).toBeVisible();
  await page.getByRole('link', { name: 'Einkaufsliste' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(item(page, 'Crème fraîche')).toHaveCount(1);

  await page.goto('/#/plan');
  await page.getByRole('link', { name: /^example\.com/ }).click();
  await expect(page.getByRole('button', { name: 'Als bereit markieren' })).toBeVisible();
  await page.getByLabel('Unsere Notiz').fill('Mit Cheddar');
  await page.getByLabel('Unsere Notiz').blur();
  await page.reload();
  await expect(page.getByLabel('Unsere Notiz')).toHaveValue('Mit Cheddar');

  await page.getByLabel('Name').fill('Burger-Video');
  await page.getByLabel('Name').blur();
  await page.reload();
  await expect(page.getByLabel('Name')).toHaveValue('Burger-Video');
  await page.getByLabel('Name').fill('');
  await page.getByLabel('Name').blur();
  await expect(page.getByLabel('Name')).toHaveValue('example.com');
});
