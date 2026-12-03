// The page of a recipe or a plan entry, and the sheet that puts a recipe's ingredients on the list.

import { addToList, apply, ingredient, isChecked, isStaple, productFor, quickAdd, readyChanges, recipeCost, scale } from './model.js';
import { productPicker } from './picker.js';
import { day, formatAmount, h, icon, locale, money, parseNumber, sure, t, tn, toast } from './ui.js';
import { change, render, state, undoable } from './state.js';
import { cook, entryName, markReady, nextStep, photo, planRecipe, shopping, when } from './plan.js';
import { folderChips, noteField } from './recipes.js';


// A plan entry shows as its recipe's page, or as a page of its own when it is a link or a note.
export function entryScreen(id) {
  const entry = state.data.plan_entries.find((e) => e.id === id);
  if (!entry) {
    location.replace('#/plan');
    return h('div');
  }
  return page(state.data.recipes.find((r) => r.id === entry.recipe_id), entry, '#/plan', t('plan.title'), false);
}

// A recipe opened from the recipes shows with its plan entry, if it has one.
export function recipeScreen(id) {
  const recipe = state.data.recipes.find((r) => r.id === id);
  if (!recipe) {
    location.replace('#/recipes');
    return h('div');
  }
  return page(recipe, state.data.plan_entries.find((e) => e.recipe_id === id), '#/recipes', t('recipes.title'), true);
}

// editing is the ingredient line being edited in place, as "<recipe id>:<line number>".
let editing = null;
// editingSteps is the recipe whose steps are being edited.
let editingSteps = null;

// stepsSection is how a recipe is made, numbered. Edit turns it into a field with a step a line, which is what a
// recipe without steps shows.
function stepsSection(recipe, save) {
  const steps = recipe.steps ?? [];
  const edit = editingSteps === recipe.id || steps.length === 0;
  return h('section', {},
    h('div', { class: 'section-head' }, h('h2', {}, h('label', { for: 'steps' }, t('entry.steps'))),
      !edit && h('button', { class: 'link', onclick: () => { editingSteps = recipe.id; render(); document.getElementById('steps')?.focus(); } }, t('action.edit'))),
    edit
      ? h('textarea', {
        id: 'steps', class: 'note', rows: Math.max(3, steps.length * 2), placeholder: t('entry.steps_placeholder'), value: steps.join('\n'),
        onblur: (e) => {
          editingSteps = null;
          const next = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
          if (next.join('\n') === steps.join('\n')) render();
          else save({ steps: next });
        },
      })
      : h('ol', { class: 'steps' }, steps.map((s) => h('li', {}, s))));
}

// page is the one page of a recipe, whichever way it is reached: how it is planned, what it takes, the household's
// folder and note. Opened from the recipes it is edited in place, and one from the web stops following its site with
// the first change; opened from the plan it only takes a note and the portions to cook. Without a recipe it is a plan
// entry that is a link or a note.
function page(recipe, entry, back, backTitle, edit) {
  const name = recipe?.name ?? entryName(entry);
  const save = (fields) => change({ entity: 'recipes', entity_id: recipe.id, fields });
  const plan = (fields) => change({ entity: 'plan_entries', entity_id: entry.id, fields });
  const link = recipe?.url ?? entry?.url;
  // The recipes show a recipe as it is written, the plan for as many as are to be cooked.
  const portions = edit ? recipe.portions : entry?.portions ?? recipe?.portions;
  const nutrition = recipe?.nutrition ?? {};
  const lines = recipe?.ingredients ?? [];
  // A handler reads the lines as they are when it runs: the screen may not have been drawn again since the last change.
  const current = () => state.data.recipes.find((r) => r.id === recipe.id).ingredients;
  const currency = state.household.currency;
  const cost = recipe && recipeCost(state.data, recipe, currency, portions);
  const site = recipe?.url && (recipe.book ?? new URL(recipe.url).hostname.replace(/^www\./, ''));
  const cooked = recipe ? state.data.cooked.filter((c) => c.recipe_id === recipe.id).map((c) => c.date).sort() : [];
  const progress = entry && shopping(entry);
  const fact = (glyph, label, value, id) => h('div', { class: 'row-field' }, h(id ? 'label' : 'span', { class: 'fact', ...(id && { for: id }) }, icon(glyph, 20), label), value);
  const stepper = (value, set) => h('span', { class: 'portions' },
    h('button', { class: 'round small', 'aria-label': t('entry.fewer'), onclick: () => set(Math.max(1, (value ?? 1) - 1)) }, icon('minus', 16)),
    h('b', { 'aria-live': 'polite' }, value ?? '–'),
    h('button', { class: 'round small', 'aria-label': t('entry.more'), onclick: () => set((value ?? 0) + 1) }, icon('plus', 16)));
  // What a site says a recipe makes, "2 Bleche", is its portions under another name: its number follows them.
  const number = /\d+([.,]\d+)?/;
  const remove = async () => {
    // A site's recipe asks first: no toast takes back what the server then keeps away from the site's next reading.
    if (recipe.source_id) {
      if (!await sure({ title: `${t('recipes.remove')}: ${name}`, detail: t('recipes.remove_detail', { site }), ok: t('list.remove') })) return;
      location.hash = '#/recipes';
      change({ entity: 'recipes', entity_id: recipe.id, delete: true });
    } else {
      location.hash = '#/recipes';
      undoable(t('undo.deleted', { name }), { entity: 'recipes', entity_id: recipe.id, delete: true });
    }
  };

  return h('div', { class: 'screen entry' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: back }, icon('back', 22), backTitle),
      link && h('a', { class: 'pill', href: link, target: '_blank', rel: 'noopener' }, h('span', { class: 'clip' }, recipe ? site : t('entry.open_link')), icon('external', 16)),
      // The red bin takes what the page is of away: the recipe from the household, or the entry from the plan.
      edit ? h('button', { class: 'round danger', 'aria-label': t(recipe.source_id ? 'recipes.remove' : 'own.delete'), onclick: remove }, icon('trash', 20))
        : h('button', {
          class: 'round danger', 'aria-label': t('entry.delete'),
          onclick: () => {
            if (!recipe) location.hash = '#/plan';
            undoable(t('undo.removed', { name }), { entity: 'plan_entries', entity_id: entry.id, delete: true });
          },
        }, icon('trash', 20))),
    photo(recipe, { class: 'hero' }),
    h('header', {},
      edit
        ? h('input', {
          class: 'title-field', value: name, required: true, 'aria-label': t('own.name'),
          onchange: (e) => e.target.value.trim() && save({ name: e.target.value.trim() }),
        })
        : h('h1', {}, name)),
    edit && folderChips(recipe),
    // The plan's state moves on its own: the ingredients on the list plan it, the last of them bought makes it ready.
    entry && h('div', { class: 'card rows plan-card' },
      h('div', { class: 'plan-head' },
        when(entry, name),
        h('span', { class: 'lines' }, h('span', { class: 'name' }, t(`entry.${entry.state}`)),
          progress ?? (entry.state === 'planned' && h('span', { class: 'sub' }, t('plan.nothing_on_list')))))),
    // The recipe's facts, a row each: how long it takes, how many it is for, what it makes, how often it was cooked and
    // what a portion costs.
    recipe && h('div', { class: 'card rows facts' },
      (edit || recipe.minutes) && fact('clock', t('entry.time'), edit
        ? h('span', { class: 'inputs' },
          h('input', {
            id: 'minutes', type: 'text', inputmode: 'numeric', class: 'amount', value: recipe.minutes ?? '', placeholder: '–',
            onchange: (e) => save({ minutes: Math.round(parseNumber(e.target.value)) || null }),
          }), h('span', { class: 'suffix' }, t('unit.min')))
        : h('span', { class: 'value' }, t('plan.minutes', { n: recipe.minutes })), edit && 'minutes'),
      fact('users', t('entry.portions'), edit
        ? stepper(recipe.portions, (n) => save({ portions: n, ...(recipe.yield && { yield: recipe.yield.replace(number, String(n)) }) }))
        : stepper(portions, (n) => plan({ portions: n }))),
      cooked.length > 0 && fact('fork', t('plan.cooked'), h('span', { class: 'value' }, t('plan.cooked_count', { n: cooked.length, last: day(cooked.at(-1)) }))),
      cost.total > 0 && fact('coin', t(cost.portion != null ? 'cost.label_portion' : 'cost.label'),
        h('b', { class: 'value' }, t('cost.about', { amount: money(cost.portion ?? cost.total, currency) }))),
      // The plan only reads a recipe: this leads to where it is changed.
      !edit && h('a', { class: 'row-field', href: `#/recipe/${recipe.id}` }, h('span', { class: 'fact grow' }, icon('pencil', 20), t('entry.edit_in_recipes')), icon('chevron', 18))),
    // Opened from the recipes, each value is a field; emptied, it goes.
    recipe && (edit || Object.keys(nutrition).length > 0) && [
      h('div', { class: 'tiles four' }, ['kcal', 'carbs', 'protein', 'fat'].filter((k) => edit || nutrition[k] != null).map((k) => h('div', { class: 'tile' },
        edit
          ? h('input', {
            type: 'text', inputmode: 'numeric', class: 'value', value: nutrition[k] != null ? Math.round(nutrition[k]) : '', placeholder: '–',
            'aria-label': t(`entry.${k}`),
            onchange: (e) => {
              const n = parseNumber(e.target.value);
              const { [k]: _, ...rest } = nutrition;
              const next = n != null && n >= 0 ? { ...rest, [k]: n } : rest;
              save({ nutrition: Object.keys(next).length > 0 ? next : null });
            },
          })
          : h('span', { class: 'value' }, k === 'kcal' ? String(Math.round(nutrition[k])) : `${Math.round(nutrition[k])} g`),
        h('span', { class: 'sub' }, t(`entry.${k}`))))),
      h('p', { class: 'hint' }, t('entry.per_portion'))],
    recipe && h('section', {},
      h('h2', {}, t('entry.ingredients')),
      h('ul', { class: 'card rows ingredients' },
        lines.map((text, i) => {
          if (edit && editing === `${recipe.id}:${i}`) {
            return h('li', { class: 'row-field' }, h('form', { class: 'grow add-line', onsubmit: (e) => { e.preventDefault(); e.target.elements.line.blur(); } },
              h('input', {
                id: 'edit-line', name: 'line', value: text, autocomplete: 'off', enterkeyhint: 'done', 'aria-label': t('own.edit_line', { line: text }),
                // Emptied, the line goes.
                onblur: (e) => {
                  editing = null;
                  const all = current();
                  const line = e.target.value.trim();
                  if (line === all[i]) render();
                  else save({ ingredients: line ? all.with(i, line) : all.filter((_, j) => j !== i) });
                },
              })));
          }
          const ing = ingredient(text);
          const product = productFor(state.data, ing.name);
          const item = product && state.data.items.find((x) => x.product_id === product.id);
          const tag = item ? (isChecked(item) ? 'bought' : 'on_list') : product === null ? 'never' : isStaple(state.data, product) ? 'staple' : ing.optional ? 'optional' : null;
          return h('li', { class: 'row-field' },
            h('span', { class: 'amount' }, formatAmount(scale(ing.amount, recipe.portions, portions), ing.unit)),
            edit ? h('button', {
              class: 'line-edit grow', 'aria-label': t('own.edit_line', { line: text }),
              onclick: () => { editing = `${recipe.id}:${i}`; render(); document.getElementById('edit-line')?.focus(); },
            }, ing.name) : h('span', { class: 'grow' }, ing.name),
            cost.lines[i] > 0 && h('span', { class: 'line-cost' }, cost.lines[i].toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
            // What the cost leaves out says so on its own line.
            cost.total > 0 && cost.lines[i] == null && h('span', { class: 'tag off' }, t('entry.tag_no_price')),
            tag && h('span', { class: `tag ${tag}` }, t(`entry.tag_${tag}`)));
        }),
        // The row that adds a line has an id, so that it stays in place with its focus when a line is added above it.
        edit && h('li', { class: 'row-field', id: 'add-line' }, h('form', {
          class: 'grow add-line',
          onsubmit: (e) => {
            e.preventDefault();
            const line = e.target.elements.line;
            const text = line.value.trim();
            if (!text) return;
            line.value = '';
            save({ ingredients: [...current(), text] });
          },
        }, icon('plus', 18), h('input', { name: 'line', autocomplete: 'off', enterkeyhint: 'done', placeholder: t('own.line_placeholder'), 'aria-label': t('own.add_line') }))))),
    recipe && (edit ? stepsSection(recipe, save)
      : recipe.steps?.length > 0 && h('section', {}, h('h2', {}, t('entry.steps')), h('ol', { class: 'steps' }, recipe.steps.map((step) => h('li', {}, step))))),
    recipe ? noteField('recipes', recipe) : noteField('plan_entries', entry),
    // What the page is for comes last, on the right: planning a recipe, or a plan entry's next step.
    h('div', { class: 'bottombar wide' },
      entry ? entryActions(entry, recipe) : [
        lines.length > 0 && h('a', { class: 'button', href: `#/ingredients/r:${recipe.id}` }, t('entry.to_list')),
        h('button', { class: 'button primary', onclick: () => { planRecipe(recipe); toast(t('own.planned')); } }, icon('plus', 20), t('recipes.to_plan'))]));
}

// entryActions are a plan entry's next step, with cooking beside it: a ready one is cooked; one whose ingredients are
// on the list, or that has none to buy, is marked ready; the rest go to the list.
function entryActions(entry, recipe) {
  const cookIt = (primary) => h('button', { class: `button${primary ? ' primary' : ''}`, onclick: () => { location.hash = '#/plan'; cook(entry); } }, t('plan.cooked'));
  if (entry.state === 'ready') return [cookIt(true)];
  return [cookIt(false), nextStep(entry, recipe) === 'list'
    ? h('a', { class: 'button primary', href: `#/ingredients/${entry.id}` }, icon('plus', 20), t('entry.to_list'))
    : h('button', { class: 'button primary', onclick: () => { location.hash = '#/plan'; markReady(entry, recipe); } }, icon('check', 20), t('ingredients.mark_ready'))];
}

// The sheet is for a plan entry's recipe, or for a recipe without a plan, "r:<id>". It
// keeps its choices while it is open: the portions, the ingredients left out or added, the products chosen for
// ingredients and the ingredients answered in the card on top, by their number.
export function ingredientsScreen(id, sheet) {
  const unplanned = id.startsWith('r:') ? state.data.recipes.find((r) => r.id === id.slice(2)) : null;
  const entry = unplanned ? null : state.data.plan_entries.find((e) => e.id === id);
  const recipe = unplanned ?? (entry && state.data.recipes.find((r) => r.id === entry.recipe_id));
  const back = entry ? `#/entry/${entry.id}` : `#/recipe/${recipe?.id}`;
  if (!recipe) {
    location.replace(id.startsWith('r:') ? '#/recipes' : '#/plan');
    return h('div');
  }
  if (!sheet.picks) Object.assign(sheet, { portions: entry?.portions ?? recipe.portions ?? null, toggled: new Set(), picks: new Map(), picking: null, answered: new Set(), match: {} });
  const rows = recipe.ingredients.map((text, i) => {
    const ing = ingredient(text);
    const product = sheet.picks.has(i) ? sheet.picks.get(i) : productFor(state.data, ing.name);
    const usual = product !== null && product !== undefined && !isStaple(state.data, product) && !ing.optional;
    const on = product ? usual !== sheet.toggled.has(i) : false;
    return { i, text, ing, product, on, staple: !usual, amount: scale(ing.amount, recipe.portions, sheet.portions) };
  });
  const chosen = rows.filter((r) => r.on);
  // The ingredients without a product come one after another in a card on top. The list shows them greyed out until
  // they are answered.
  const open = rows.filter((r) => r.product === undefined && !sheet.answered.has(r.i));
  const asked = open[0];
  // answer takes a product, null for never bought, or nothing to skip.
  const answer = (product) => {
    sheet.answered.add(asked.i);
    if (product !== undefined) {
      sheet.picks.set(asked.i, product);
      sheet.toggled.delete(asked.i);
    }
    sheet.match = {};
    render();
  };
  // add puts what is chosen on the list, which plans an entry; ready instead says it is all at home, which takes what
  // the entry put on the list off it. Either remembers the products chosen for ingredients.
  const add = (ready) => {
    let data = state.data;
    const changes = [];
    const push = (c) => {
      changes.push(c);
      data = apply(data, [c]);
    };
    for (const [i, product] of sheet.picks) {
      push({ entity: 'ingredient_mappings', entity_id: crypto.randomUUID(), fields: { name: rows[i].ing.name.toLowerCase(), product_id: product?.id ?? null } });
    }
    location.hash = entry ? '#/plan' : back;
    if (ready) {
      const [own, ...rest] = readyChanges(data, entry);
      own.fields.portions = sheet.portions;
      change(...changes);
      undoable(t('undo.ready', { name: recipe.name }), own, ...rest);
      return;
    }
    for (const r of chosen) {
      push(addToList(data, r.product, { amount: r.amount, unit: r.ing.unit }, entry && { entry_id: entry.id, amount: r.amount, unit: r.ing.unit }));
    }
    if (entry) push({ entity: 'plan_entries', entity_id: entry.id, fields: { state: 'planned', portions: sheet.portions, added: entry.added + chosen.length } });
    change(...changes);
    toast(tn('ingredients.added', chosen.length));
  };

  const row = (r) => {
    const item = r.product && state.data.items.find((x) => x.product_id === r.product.id && !isChecked(x));
    const same = r.product && r.product.name.toLowerCase() === r.ing.name.toLowerCase();
    const note = r.product === undefined ? null
      : r.product === null ? t('ingredients.never')
        : [!same && r.product.name,
          item ? (item.amount != null ? t('ingredients.on_list', { amount: formatAmount(item.amount, item.unit) }) : t('ingredients.on_list_plain'))
            : r.product.package_amount && t('ingredients.package', { size: formatAmount(r.product.package_amount, r.product.package_unit) }),
          r.ing.optional && t('ingredients.optional')].filter(Boolean).join(' · ');
    const pick = () => { sheet.picking = sheet.picking === r.i ? null : r.i; delete sheet.search; render(); };
    const waiting = open.includes(r);
    return h('li', { class: `ingredient${waiting ? ' open' : ''}`, 'data-id': r.i },
      h('div', { class: 'pick' },
        h('input', { type: 'checkbox', id: `ing-${r.i}`, checked: r.on, disabled: !r.product, 'aria-label': r.ing.name,
          onchange: () => { sheet.toggled.has(r.i) ? sheet.toggled.delete(r.i) : sheet.toggled.add(r.i); render(); } }),
        h('span', { class: 'lines' },
          h('label', { class: 'name', for: `ing-${r.i}` }, r.ing.name),
          // The product is what the ingredient means: tapping it chooses another.
          waiting
            ? h('span', { class: 'sub' }, t('ingredients.open'))
            : r.product === undefined
            ? h('button', { class: 'link small', onclick: pick }, t('ingredients.choose'))
            : h('button', { class: 'sub product', 'aria-label': t('ingredients.change_for', { name: r.ing.name }), onclick: pick },
              note || (r.product.staple ? t('ingredients.staple') : state.data.categories.find((c) => c.id === r.product.category_id)?.name))),
        h('span', { class: 'amount' }, formatAmount(r.amount, r.ing.unit))),
      !waiting && sheet.picking === r.i && productPicker({
        kept: sheet,
        name: quickAdd(r.ing.name, state.data.products).text,
        noneLabel: t('ingredients.never_buy'),
        onChoose: (product) => {
          sheet.picks.set(r.i, product);
          sheet.picking = null;
          sheet.toggled.delete(r.i);
          render();
        },
      }));
  };

  return h('div', { class: 'screen ingredients-sheet' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill', href: back }, t('action.cancel'))),
    h('header', {}, h('h1', { class: 'small' }, recipe.name), h('p', { class: 'hint' }, t('ingredients.title'))),
    recipe.portions && h('div', { class: 'card stepper' },
      h('span', {}, t('ingredients.amount')),
      h('span', { class: 'inputs' },
        h('button', { class: 'round small', 'aria-label': t('ingredients.less'), onclick: () => { sheet.portions = Math.max(1, (sheet.portions ?? 1) - 1); render(); } }, '−'),
        h('span', { class: 'value', 'aria-live': 'polite' }, recipe.yield?.replace(/\d+([.,]\d+)?/, String(sheet.portions)) ?? String(sheet.portions)),
        h('button', { class: 'round small', 'aria-label': t('ingredients.more'), onclick: () => { sheet.portions = (sheet.portions ?? 0) + 1; render(); } }, '+'))),
    asked && h('section', { class: 'card match', 'data-id': `match-${asked.i}` },
      h('div', { class: 'match-head' },
        h('span', { class: 'name' }, asked.ing.name),
        h('span', { class: 'sub' }, t('ingredients.match_of', { n: sheet.answered.size + 1, total: sheet.answered.size + open.length }))),
      h('p', { class: 'hint' }, t('ingredients.which')),
      productPicker({ kept: sheet.match, name: quickAdd(asked.ing.name, state.data.products).text, onChoose: answer }),
      h('div', { class: 'match-actions' },
        h('button', { class: 'link', onclick: () => answer(null) }, t('ingredients.never_buy')),
        h('button', { class: 'link', onclick: () => answer() }, t('ingredients.skip')))),
    [['ingredients.buy', rows.filter((r) => !r.staple || open.includes(r))], ['ingredients.staples', rows.filter((r) => r.staple && !open.includes(r))]]
      .filter(([, list]) => list.length)
      .map(([title, list]) => h('section', {}, h('h2', {}, t(title)), h('ul', { class: 'card rows' }, list.map(row)))),
    h('p', { class: 'hint' }, t('ingredients.remembered')),
    h('div', { class: 'bottombar wide' },
      // A plan entry can always be said to be ready, with nothing to buy as the only way left.
      entry && chosen.length > 0 && h('button', { class: 'button', onclick: () => add(true) }, t('entry.ready')),
      entry && chosen.length === 0
        ? h('button', { class: 'button primary', onclick: () => add(true) }, icon('check', 20), t('ingredients.mark_ready'))
        : h('button', { class: 'button primary', disabled: chosen.length === 0, onclick: () => add(false) }, tn('ingredients.add', chosen.length))));
}
