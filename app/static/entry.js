// The page of a recipe or a plan entry, and the sheet that puts a recipe's ingredients on the list.

import { addToList, apply, ingredient, isChecked, isStaple, productFor, quickAdd, recipeCost, scale } from './model.js';
import { productPicker } from './picker.js';
import { api, fail, formatAmount, h, icon, locale, money, sure, t, tn, toast } from './ui.js';
import { change, path, render, state, sync } from './state.js';
import { cook, cookedLine, entryName, photo, planRecipe } from './plan.js';
import { folderChips, noteField } from './recipes.js';

const states = ['idea', 'planned', 'ready'];

// A plan entry shows as its recipe's page, or as a page of its own when it is a link or a note.
export function entryScreen(id) {
  const entry = state.data.plan_entries.find((e) => e.id === id);
  if (!entry) {
    location.replace('#/plan');
    return h('div');
  }
  return page(state.data.recipes.find((r) => r.id === entry.recipe_id), entry, '#/plan', t('plan.title'));
}

// A recipe opened from the recipes shows with its plan entry, if it has one.
export function recipeScreen(id) {
  const recipe = state.data.recipes.find((r) => r.id === id);
  if (!recipe) {
    location.replace('#/recipes');
    return h('div');
  }
  return page(recipe, state.data.plan_entries.find((e) => e.recipe_id === id), '#/recipes', t('recipes.title'));
}

// page is the one page of a recipe, whichever way it is reached: how it is planned, what it takes, the household's
// folder and note. One of the household's own is edited in place; one from the web follows its site until "Edit"
// makes it the household's own. Without a recipe it is a plan entry that is a link or a note.
function page(recipe, entry, back, backTitle) {
  const own = recipe && !recipe.url;
  const list = recipe?.kind === 'list';
  const name = recipe?.name ?? entryName(entry);
  const save = (fields) => change({ entity: 'recipes', entity_id: recipe.id, fields });
  const plan = (fields) => change({ entity: 'plan_entries', entity_id: entry.id, fields });
  const link = recipe?.url ?? entry?.url;
  const portions = entry?.portions ?? recipe?.portions;
  const nutrition = recipe?.nutrition ?? {};
  const lines = recipe?.ingredients ?? [];
  // A handler reads the lines as they are when it runs: the screen may not have been drawn again since the last change.
  const current = () => state.data.recipes.find((r) => r.id === recipe.id).ingredients;
  const currency = state.household.currency;
  const cost = recipe && recipeCost(state.data, recipe, currency, portions);
  const site = recipe?.url && (recipe.book ?? new URL(recipe.url).hostname.replace(/^www\./, ''));

  return h('div', { class: 'screen entry' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: back }, icon('back', 22), backTitle),
      link && !recipe && h('a', { class: 'pill', href: link, target: '_blank', rel: 'noopener' }, t('entry.open_link'), icon('external', 16)),
      recipe?.url && h('button', {
        class: 'pill',
        onclick: async () => {
          if (!await sure({ title: t('recipes.edit_title', { name }), detail: t('recipes.edit_detail', { site }), ok: t('recipes.edit') })) return;
          try {
            await api('POST', path(`/recipes/${recipe.id}/own`));
            await sync();
          } catch (err) {
            fail(err);
          }
        },
      }, t('recipes.edit'))),
    photo(recipe, { class: 'hero' }),
    h('header', {},
      own
        ? h('input', {
          class: 'title-field', value: name, required: true, 'aria-label': t('own.name'),
          onchange: (e) => e.target.value.trim() && save({ name: e.target.value.trim() }),
        })
        : h('h1', {}, name),
      recipe && h('p', { class: 'hint' },
        recipe.url && h('a', { class: 'link', href: recipe.url, target: '_blank', rel: 'noopener' }, site, icon('external', 14)),
        recipe.url && cookedLine(recipe) && ' · ', cookedLine(recipe))),
    own && h('div', { class: 'segmented two', role: 'radiogroup', 'aria-label': t('own.kind') }, ['recipe', 'list'].map((k) => h('button', {
      role: 'radio', 'aria-checked': String(recipe.kind === k), onclick: () => save({ kind: k }),
    }, t(`own.kind_${k}`)))),
    entry && [
      h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': t('entry.state') },
        states.map((s) => h('button', { role: 'radio', 'aria-checked': String(entry.state === s), onclick: () => plan({ state: s }) }, t(`entry.${s}`)))),
      h('p', { class: 'hint' }, t(`entry.${entry.state}_hint`)),
      h('div', { class: 'card rows' },
        h('div', { class: 'row-field' }, h('label', { for: 'date' }, t('entry.date')),
          h('input', { id: 'date', type: 'date', value: entry.date ?? '', onchange: (e) => plan({ date: e.target.value || null }) })),
        recipe && h('div', { class: 'row-field' }, h('label', { for: 'planned' }, recipe.yield?.replace(/^[\d.,\s]+/, '') || t('entry.portions')),
          h('input', { id: 'planned', type: 'text', inputmode: 'decimal', class: 'amount', value: portions ?? '',
            onchange: (e) => plan({ portions: Number(e.target.value.replace(',', '.')) || null }) })))],
    own && !list && !entry && h('div', { class: 'card rows' }, h('div', { class: 'row-field' }, h('label', { for: 'portions' }, t('entry.portions')),
      h('input', {
        id: 'portions', type: 'text', inputmode: 'decimal', class: 'amount', value: recipe.portions ?? '',
        onchange: (e) => save({ portions: Number(e.target.value.replace(',', '.')) || null }),
      }))),
    recipe && (recipe.minutes || recipe.yield) && h('div', { class: 'tiles two' },
      recipe.minutes && h('div', { class: 'tile' }, h('span', { class: 'label' }, t('entry.time')), h('span', { class: 'value' }, t('plan.minutes', { n: recipe.minutes }))),
      recipe.yield && h('div', { class: 'tile' }, h('span', { class: 'label' }, t('entry.makes')), h('span', { class: 'value' }, recipe.yield),
        portions && portions !== recipe.portions && h('span', { class: 'sub' }, t('entry.planned_for', { n: portions })))),
    Object.keys(nutrition).length > 0 && [
      h('div', { class: 'tiles four' }, ['kcal', 'carbs', 'protein', 'fat'].filter((k) => nutrition[k] != null).map((k) => h('div', { class: 'tile' },
        h('span', { class: 'value' }, k === 'kcal' ? String(Math.round(nutrition[k])) : `${Math.round(nutrition[k])} g`), h('span', { class: 'sub' }, t(`entry.${k}`))))),
      h('p', { class: 'hint' }, t('entry.per_portion'))],
    recipe && folderChips(recipe),
    cost?.total > 0 && h('div', { class: 'card recipe-cost' },
      h('span', { class: 'value' }, cost.portion != null ? t('cost.per_portion', { amount: money(cost.portion, currency) }) : t('cost.about', { amount: money(cost.total, currency) })),
      h('span', { class: 'sub' }, [cost.portion != null && t('cost.for', { amount: money(cost.total, currency), n: portions }), cost.missing > 0 && tn('cost.missing', cost.missing)].filter(Boolean).join(' · '))),
    (lines.length > 0 || own) && h('section', {},
      h('h2', {}, t(list ? 'own.items' : 'entry.ingredients')),
      h('ul', { class: 'card rows ingredients' },
        lines.map((text, i) => {
          const ing = ingredient(text);
          const product = productFor(state.data, ing.name);
          const item = product && state.data.items.find((x) => x.product_id === product.id);
          const tag = item ? (isChecked(item) ? 'bought' : 'on_list') : product === null ? 'never' : isStaple(state.data, product) ? 'staple' : ing.optional ? 'optional' : null;
          return h('li', { class: 'row-field' },
            h('span', { class: 'amount' }, formatAmount(scale(ing.amount, recipe.portions, portions), ing.unit)),
            h('span', { class: 'grow' }, ing.name),
            cost.lines[i] > 0 && h('span', { class: 'line-cost' }, cost.lines[i].toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
            tag && h('span', { class: `tag ${tag}` }, t(`entry.tag_${tag}`)),
            own && h('button', {
              class: 'icon', 'aria-label': t('own.remove_line', { line: text }),
              onclick: () => save({ ingredients: current().filter((_, j) => j !== i) }),
            }, icon('close', 18)));
        }),
        // The row that adds a line has an id, so that it stays in place with its focus when a line is added above it.
        own && h('li', { class: 'row-field', id: 'add-line' }, h('form', {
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
    recipe && noteField(recipe),
    entry && h('button', {
      class: 'link danger',
      onclick: async () => {
        if (!await sure({ title: `${t('entry.delete')}: ${name}` })) return;
        if (!recipe) location.hash = '#/plan';
        change({ entity: 'plan_entries', entity_id: entry.id, delete: true });
      },
    }, t('entry.delete')),
    recipe && !recipe.source_id && h('button', {
      class: 'link danger',
      onclick: async () => {
        if (!await sure({ title: `${t('own.delete')}: ${name}`, detail: t('own.delete_confirm') })) return;
        location.hash = '#/recipes';
        change({ entity: 'recipes', entity_id: recipe.id, delete: true });
      },
    }, t('own.delete')),
    h('div', { class: 'bottombar wide' },
      lines.length > 0 && (entry || list) && h('a', { class: 'button primary grow', href: `#/ingredients/${entry ? entry.id : `r:${recipe.id}`}` }, icon('plus', 20), t('entry.to_list')),
      entry && h('button', { class: 'button', onclick: () => { location.hash = '#/plan'; cook(entry); toast(t('entry.cooked_done')); } }, t('plan.cooked')),
      recipe && !entry && !list && h('button', { class: 'button primary grow', onclick: () => { planRecipe(recipe); toast(t('own.planned')); } }, icon('plus', 20), t('recipes.to_plan'))));
}

// The sheet is for a plan entry's recipe, or for one of the household's own lists, "r:<id>", which needs no plan. It
// keeps its choices while it is open: the portions, the ingredients left out or added, and the products chosen for
// ingredients, by their number.
export function ingredientsScreen(id, sheet) {
  const list = id.startsWith('r:') ? state.data.recipes.find((r) => r.id === id.slice(2)) : null;
  const entry = list ? null : state.data.plan_entries.find((e) => e.id === id);
  const recipe = list ?? (entry && state.data.recipes.find((r) => r.id === entry.recipe_id));
  const back = entry ? `#/entry/${entry.id}` : '#/recipes';
  if (!recipe) {
    location.replace(id.startsWith('r:') ? '#/recipes' : '#/plan');
    return h('div');
  }
  if (!sheet.picks) Object.assign(sheet, { portions: entry?.portions ?? recipe.portions ?? null, toggled: new Set(), picks: new Map(), picking: null });
  const rows = recipe.ingredients.map((text, i) => {
    const ing = ingredient(text);
    const product = sheet.picks.has(i) ? sheet.picks.get(i) : productFor(state.data, ing.name);
    const usual = product !== null && product !== undefined && !isStaple(state.data, product) && !ing.optional;
    const on = product ? usual !== sheet.toggled.has(i) : false;
    return { i, text, ing, product, on, staple: !usual, amount: scale(ing.amount, recipe.portions, sheet.portions) };
  });
  const chosen = rows.filter((r) => r.on);
  // With nothing to buy, the sheet still moves a plan entry on: to ready, unless some of it is on the list already.
  const waiting = entry && state.data.items.some((i) => (i.plan ?? []).some((l) => l.entry_id === entry.id));
  const next = entry && (chosen.length || waiting ? (entry.state === 'idea' ? 'planned' : entry.state) : 'ready');

  const add = () => {
    let data = state.data;
    const changes = [];
    const push = (c) => {
      changes.push(c);
      data = apply(data, [c]);
    };
    for (const [i, product] of sheet.picks) {
      push({ entity: 'ingredient_mappings', entity_id: crypto.randomUUID(), fields: { name: rows[i].ing.name.toLowerCase(), product_id: product?.id ?? null } });
    }
    for (const r of chosen) {
      push(addToList(data, r.product, { amount: r.amount, unit: r.ing.unit }, entry && { entry_id: entry.id, amount: r.amount, unit: r.ing.unit }));
    }
    if (entry) {
      push({ entity: 'plan_entries', entity_id: entry.id,
        fields: { state: next, portions: sheet.portions, added: entry.added + chosen.length } });
    }
    location.hash = entry ? '#/plan' : '#/recipes';
    change(...changes);
    if (chosen.length) toast(tn('ingredients.added', chosen.length));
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
    return h('li', { class: 'ingredient', 'data-id': r.i },
      h('div', { class: 'pick' },
        h('input', { type: 'checkbox', id: `ing-${r.i}`, checked: r.on, disabled: !r.product, 'aria-label': r.ing.name,
          onchange: () => { sheet.toggled.has(r.i) ? sheet.toggled.delete(r.i) : sheet.toggled.add(r.i); render(); } }),
        h('span', { class: 'lines' },
          h('label', { class: 'name', for: `ing-${r.i}` }, r.ing.name),
          // The product is what the ingredient means: tapping it chooses another.
          r.product === undefined
            ? h('button', { class: 'link small', onclick: pick }, t('ingredients.choose'))
            : h('button', { class: 'sub product', 'aria-label': t('ingredients.change_for', { name: r.ing.name }), onclick: pick },
              note || (r.product.staple ? t('ingredients.staple') : state.data.categories.find((c) => c.id === r.product.category_id)?.name))),
        h('span', { class: 'amount' }, formatAmount(r.amount, r.ing.unit))),
      sheet.picking === r.i && productPicker({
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
    [['ingredients.buy', rows.filter((r) => !r.staple)], ['ingredients.staples', rows.filter((r) => r.staple)]]
      .filter(([, list]) => list.length)
      .map(([title, list]) => h('section', {}, h('h2', {}, t(title)), h('ul', { class: 'card rows' }, list.map(row)))),
    h('p', { class: 'hint' }, t('ingredients.remembered')),
    h('div', { class: 'bottombar wide' },
      h('button', { class: 'button primary grow', disabled: !entry && chosen.length === 0, onclick: add },
        chosen.length || !entry ? tn('ingredients.add', chosen.length) : t(`ingredients.mark_${next}`))));
}
