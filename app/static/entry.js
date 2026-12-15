// The page of a recipe or a plan entry, and the sheet that puts a recipe's ingredients on the list.

import { addToList, apply, ingredient, isChecked, isStaple, portionChanges, productFor, quickAdd, readyChanges, recipeCost, scale, yieldFor } from './model.js';
import { productSheet } from './item.js';
import { productPicker } from './picker.js';
import { api, day, fail, formatAmount, h, icon, locale, money, parseNumber, sure, t, tn, toast } from './ui.js';
import { change, path, render, state, sync, undoable } from './state.js';
import { cook, entryName, markReady, nextStep, onList, photo, planRecipe, shopping, stepBack, unplan, when } from './plan.js';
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

// A recipe opened from the recipes shows with its plan entry, if it has one. The screen keeps the portions its amounts
// are shown for.
export function recipeScreen(id, kept) {
  const recipe = state.data.recipes.find((r) => r.id === id);
  if (!recipe) {
    location.replace('#/recipes');
    return h('div');
  }
  const entry = state.data.plan_entries.find((e) => e.recipe_id === id);
  // Opened from its plan entry's page or from the history, the recipe leads back there.
  const fromPlan = entry && state.from === `#/entry/${entry.id}`;
  const from = fromPlan || state.from === '#/history' ? state.from : '#/recipes';
  return page(recipe, entry, from, t(fromPlan ? 'plan.title' : from === '#/history' ? 'plan.history' : 'recipes.title'), true, kept);
}

// editingLines is the recipe field being edited as text, as "<recipe id>:<field>".
let editingLines = null;

// linesSection is a recipe's ingredients or steps under their heading. Edit turns them into a field with a line each,
// which is what a recipe without any shows.
function linesSection(recipe, field, save, { title, placeholder, hint, rows }, shown) {
  const lines = recipe[field] ?? [];
  const key = `${recipe.id}:${field}`;
  const edit = editingLines === key || lines.length === 0;
  return h('section', {},
    h('div', { class: 'section-head' }, h('h2', {}, h('label', { for: field }, title)),
      !edit && h('button', {
        class: 'link', 'aria-label': t('own.edit_line', { line: title }),
        onclick: () => { editingLines = key; render(); document.getElementById(field)?.focus(); },
      }, t('action.edit'))),
    edit
      ? [h('textarea', {
        id: field, class: 'note', rows: Math.max(3, rows), placeholder, value: lines.join('\n'),
        onblur: (e) => {
          editingLines = null;
          const next = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
          if (next.join('\n') === lines.join('\n')) render();
          else save({ [field]: next });
        },
      }), hint && h('p', { class: 'hint' }, hint)]
      : shown());
}

// portionStepper is the card above a recipe's amounts that says for how many they are, as the recipe names what it
// makes, "3 Bleche", with a step fewer and more.
function portionStepper(recipe, portions, set) {
  return h('div', { class: 'card stepper' },
    h('span', {}, t('ingredients.amount')),
    h('span', { class: 'inputs' },
      h('button', { class: 'round small', 'aria-label': t('ingredients.less'), onclick: () => set(Math.max(1, (portions ?? 1) - 1)) }, '−'),
      h('span', { class: 'value', 'aria-live': 'polite' }, yieldFor(recipe, portions)),
      h('button', { class: 'round small', 'aria-label': t('ingredients.more'), onclick: () => set((portions ?? 0) + 1) }, '+')));
}

// page is the one page of a recipe, whichever way it is reached: how it is planned, what it takes, the household's
// folder and note. Opened from the recipes it is edited in place, and one from the web stops following its site with
// the first change; the stepper above its amounts only shows them for more or fewer, in shown, and changes nothing.
// Opened from the plan it only takes a note and the portions to cook. Without a recipe it is a plan entry that is a
// link or a note.
function page(recipe, entry, back, backTitle, edit, shown = {}) {
  const name = recipe?.name ?? entryName(entry);
  const save = (fields) => change({ entity: 'recipes', entity_id: recipe.id, fields });
  const plan = (fields) => change({ entity: 'plan_entries', entity_id: entry.id, fields });
  const link = recipe?.url ?? entry?.url;
  // The recipes show a recipe as it is written, or for as many as their stepper says, the plan for as many as are to
  // be cooked.
  const portions = edit ? shown.portions ?? recipe.portions : entry?.portions ?? recipe?.portions;
  const nutrition = recipe?.nutrition ?? {};
  const lines = recipe?.ingredients ?? [];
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
  // A fact that is a number is a field: emptied, the fact goes, and what is no number is refused.
  const numberField = (id, value, set, suffix) => h('span', { class: 'inputs' },
    h('input', {
      id, type: 'text', inputmode: 'numeric', class: 'amount', value: value ?? '', placeholder: '–',
      onchange: (e) => {
        const n = Math.round(parseNumber(e.target.value));
        if (e.target.value.trim() && !(n > 0)) {
          e.target.value = value ?? '';
          toast(t('error.invalid'), 'error');
        } else set(n || null);
      },
    }), suffix && h('span', { class: 'suffix' }, suffix));
  // What a site says a recipe makes, "2 Bleche", is its portions under another name: its number follows them.
  const setPortions = (n) => {
    delete shown.portions;
    const made = n && yieldFor(recipe, n);
    save({ portions: n, ...(made && made !== String(n) && { yield: made }) });
  };
  // A site's recipe changed here takes the site's words again, which the server reads anew; the household's note and
  // folder stay. So does a TikTok's, changed or not: the server reads its caption once, unless asked again.
  const readOnce = recipe?.url && /(^|\.)tiktok\.com$/.test(new URL(recipe.url).hostname);
  const reset = async () => {
    if (!await sure({ title: t('entry.reset', { site }), detail: t('entry.reset_detail'), ok: t('entry.reset_ok') })) return;
    try {
      await api('POST', path('/recipes'), { url: recipe.url, reset: true });
      delete shown.portions;
      await sync();
    } catch (e) {
      fail(e);
    }
  };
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

  const ingredientRows = () => h('ul', { class: 'card rows ingredients' }, lines.map((text, i) => {
    const ing = ingredient(text);
    const product = productFor(state.data, ing.name);
    const item = product && state.data.items.find((x) => x.product_id === product.id);
    const tag = item ? (isChecked(item) ? 'bought' : 'on_list') : product === null ? 'never' : isStaple(state.data, product) ? 'staple' : ing.optional ? 'optional' : null;
    return h('li', { class: 'row-field' },
      h('span', { class: 'amount' }, formatAmount(scale(ing.amount, recipe.portions, portions), ing.unit)),
      h('span', { class: 'grow' }, ing.name),
      h('span', { class: 'tags' },
        cost.lines[i] >= 0.005 && h('span', { class: 'line-cost' }, cost.lines[i].toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
        // What the cost leaves out says so on its own line, and a price in the other dimension leads to the product's
        // weight per piece.
        cost.other[i] && h('button', { type: 'button', class: 'tag off', onclick: () => productSheet(product.id) }, t(`entry.tag_per_${cost.other[i]}`)),
        cost.total > 0 && cost.lines[i] == null && !cost.other[i] && h('span', { class: 'tag off' }, t('entry.tag_no_price')),
        tag && h('span', { class: `tag ${tag}` }, t(`entry.tag_${tag}`))));
  }));
  const stepList = () => h('ol', { class: 'steps' }, recipe.steps.map((step) => h('li', {}, step)));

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
            unplan(entry, name);
          },
        }, icon('trash', 20))),
    photo(recipe, { class: 'hero' }),
    h('header', {},
      edit
        // The name shows whole, on as many lines as it takes; Enter ends it, as in a field of one line.
        ? h('textarea', {
          class: 'title-field', rows: 1, value: name, required: true, enterkeyhint: 'done', 'aria-label': t('own.name'),
          onkeydown: (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            e.target.blur();
          },
          // A recipe keeps a name: emptied, the field shows the one it has.
          onchange: (e) => {
            const text = e.target.value.replace(/\s+/g, ' ').trim();
            if (text) save({ name: text });
            else e.target.value = name;
          },
        })
        // A link or a note is named in place: a link without a name of its own shows its site.
        : !recipe ? h('input', {
          class: 'title-field', value: name, required: !entry.url, 'aria-label': t('own.name'),
          onchange: (e) => {
            const text = e.target.value.trim();
            if (text || entry.url) plan({ text: text || null });
            else render();
          },
        })
          : h('h1', {}, name)),
    edit && folderChips(recipe),
    edit && recipe.url && (recipe.edited || readOnce) && h('p', { class: 'hint' }, recipe.edited && [t('entry.edited', { site }), ' '],
      h('button', { class: 'link', onclick: reset }, t('entry.reset', { site }))),
    // The plan's state moves forward on its own: the ingredients on the list plan it, the last of them bought makes it
    // ready. Back it moves by hand, a step at a time.
    entry && h('div', { class: 'card rows plan-card' },
      h('div', { class: 'plan-head' },
        when(entry, name),
        h('span', { class: 'lines' }, h('span', { class: 'name' }, t(`entry.${entry.state}`)),
          progress ?? (entry.state === 'planned' && h('span', { class: 'sub' }, t('plan.nothing_on_list'))))),
      entry.state !== 'idea' && h('div', { class: 'row-field' }, h('button', { class: 'link', onclick: () => stepBack(entry, recipe) },
        t(entry.state === 'ready' ? 'entry.back_planned' : 'entry.back_idea'))),
      // With ingredients on the list, the sheet that put them there takes what was left out then.
      entry.state === 'planned' && lines.length > 0 && onList(entry) && h('div', { class: 'row-field' },
        h('button', { class: 'link', onclick: () => { location.hash = `#/ingredients/${entry.id}`; } }, t('entry.more_to_list'))),
      // The recipe's page has the bin for the recipe, so its plan entry goes from here.
      edit && h('div', { class: 'row-field' }, h('button', { class: 'link', onclick: () => unplan(entry, name) }, t('entry.delete')))),
    // The recipe's facts, a row each: how long it takes, how many it is for, what it makes, how often it was cooked and
    // what a portion costs.
    recipe && h('div', { class: 'card rows facts' },
      (edit || recipe.minutes > 0) && fact('clock', t('entry.time'), edit
        ? numberField('minutes', recipe.minutes, (n) => save({ minutes: n }), t('unit.min'))
        : h('span', { class: 'value' }, t('plan.minutes', { n: recipe.minutes })), edit && 'minutes'),
      // The recipe's own portions are a fact of it, set as its time is. The plan's are for one cooking, and what the
      // entry has on the list follows them.
      fact('users', t('entry.portions'), edit
        ? numberField('portions', recipe.portions, setPortions)
        : stepper(portions, (n) => change(...portionChanges(state.data, entry, n))), edit && 'portions'),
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
              if (e.target.value.trim() && !(n >= 0)) {
                e.target.value = nutrition[k] != null ? Math.round(nutrition[k]) : '';
                return toast(t('error.invalid'), 'error');
              }
              const { [k]: _, ...rest } = nutrition;
              const next = n != null ? { ...rest, [k]: n } : rest;
              return save({ nutrition: Object.keys(next).length > 0 ? next : null });
            },
          })
          : h('span', { class: 'value' }, k === 'kcal' ? String(Math.round(nutrition[k])) : `${Math.round(nutrition[k])} g`),
        h('span', { class: 'sub' }, t(`entry.${k}`))))),
      h('p', { class: 'hint' }, t('entry.per_portion'))],
    recipe && (edit
      ? linesSection(recipe, 'ingredients', save, { title: t('entry.ingredients'), placeholder: t('own.line_placeholder'), hint: t('own.lines_hint'), rows: lines.length + 1 },
        () => [recipe.portions && portionStepper(recipe, portions, (n) => { shown.portions = n; render(); }), ingredientRows()])
      : h('section', {}, h('h2', {}, t('entry.ingredients')), ingredientRows())),
    recipe && (edit
      ? linesSection(recipe, 'steps', save, { title: t('entry.steps'), placeholder: t('entry.steps_placeholder'), rows: (recipe.steps?.length ?? 0) * 2 }, stepList)
      : recipe.steps?.length > 0 && h('section', {}, h('h2', {}, t('entry.steps')), stepList())),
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
    // What the entry has on the list already is not added again, unless it is ticked.
    const listed = entry && product && state.data.items.some((x) => x.product_id === product.id && !isChecked(x) && (x.plan ?? []).some((l) => l.entry_id === entry.id));
    const on = product ? (usual && !listed) !== sheet.toggled.has(i) : false;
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
    // The entry counts the items that wait for it: two lines for one product are one item, and so is one added to.
    const waiting = (d) => d.items.filter((i) => (i.plan ?? []).some((l) => l.entry_id === entry.id)).length;
    if (entry) push({ entity: 'plan_entries', entity_id: entry.id, fields: { state: 'planned', portions: sheet.portions, added: entry.added + waiting(data) - waiting(state.data) } });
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
    recipe.portions && portionStepper(recipe, sheet.portions, (n) => { sheet.portions = n; render(); }),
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
        // Every ingredient is matched, said never to be bought or skipped before the rest goes on the list: none is
        // left out unseen.
        : h('button', { class: 'button primary', disabled: chosen.length === 0 || open.length > 0, onclick: () => add(false) },
          open.length ? tn('ingredients.open_left', open.length) : tn('ingredients.add', chosen.length))));
}
