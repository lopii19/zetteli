// The household's own recipes and lists, its notes on recipes, and its staples to restock.

import { addToList, isChecked, isStaple } from './model.js';
import { h, icon, sure, t, toast, tn } from './ui.js';
import { change, render, state } from './state.js';
import { planRecipe } from './plan.js';

// noteField is the household's note on a recipe, its own or a site's.
export function noteField(recipe) {
  return h('section', {},
    h('h2', {}, h('label', { for: 'note' }, t('recipes.note'))),
    h('textarea', {
      id: 'note', class: 'note', rows: 3, placeholder: t('recipes.note_placeholder'), value: recipe.note ?? '',
      onchange: (e) => change({ entity: 'recipes', entity_id: recipe.id, fields: { note: e.target.value.trim() } }),
    }));
}

// ownScreen edits one of the household's own recipes or lists: its name, its lines and its note.
export function ownScreen(id) {
  const find = () => state.data.recipes.find((r) => r.id === id && !r.url);
  if (!find()) {
    location.replace('#/recipes');
    return h('div');
  }
  const save = (fields) => change({ entity: 'recipes', entity_id: id, fields });
  const line = h('input', { autocomplete: 'off', enterkeyhint: 'done', placeholder: t('own.line_placeholder'), 'aria-label': t('own.add_line') });
  const action = h('span');
  const kind = h('div', { class: 'segmented two', role: 'radiogroup', 'aria-label': t('own.kind') });
  const portions = h('input', {
    id: 'portions', type: 'text', inputmode: 'decimal', class: 'amount', value: find().portions ?? '',
    onchange: (e) => save({ portions: Number(e.target.value.replace(',', '.')) || null }),
  });
  const portionsRow = h('div', { class: 'card rows' }, h('div', { class: 'row-field' }, h('label', { for: 'portions' }, t('entry.portions')), portions));
  const heading = h('h2');
  // The row to add a line is made once and stays in place: moving its field on a redraw would take its focus, and an
  // Enter pressed just then would add nothing.
  const addRow = h('li', { class: 'row-field' }, h('form', {
    class: 'grow add-line',
    onsubmit: (e) => {
      e.preventDefault();
      const text = line.value.trim();
      if (!text) return;
      line.value = '';
      save({ ingredients: [...find().ingredients, text] });
    },
  }, icon('plus', 18), line));
  const lines = h('ul', { class: 'card rows' }, addRow);

  function draw() {
    const recipe = find();
    if (!recipe) {
      location.replace('#/recipes');
      return;
    }
    const list = recipe.kind === 'list';
    action.replaceChildren(list
      ? h('a', { class: 'pill', href: `#/ingredients/r:${id}` }, t('recipes.to_list'))
      : h('button', { class: 'pill', onclick: () => { planRecipe(recipe); toast(t('own.planned')); } }, t('recipes.plan')));
    kind.replaceChildren(...['recipe', 'list'].map((k) => h('button', {
      role: 'radio', 'aria-checked': String(recipe.kind === k), onclick: () => save({ kind: k }),
    }, t(`own.kind_${k}`))));
    portionsRow.hidden = list;
    heading.textContent = t(list ? 'own.items' : 'own.ingredients');
    for (const row of [...lines.children]) if (row !== addRow) row.remove();
    addRow.before(...recipe.ingredients.map((text, i) => h('li', { class: 'row-field' },
      h('span', { class: 'grow' }, text),
      h('button', {
        class: 'icon', 'aria-label': t('own.remove_line', { line: text }),
        onclick: () => save({ ingredients: recipe.ingredients.filter((_, j) => j !== i) }),
      }, icon('close', 18)))));
  }
  draw();

  const recipe = find();
  const screen = h('div', { class: 'screen own' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/recipes' }, icon('back', 22), t('recipes.title')), action),
    h('input', {
      class: 'title-field', value: recipe.name, required: true, 'aria-label': t('own.name'),
      onchange: (e) => e.target.value.trim() && save({ name: e.target.value.trim() }),
    }),
    kind,
    portionsRow,
    h('section', {}, heading, lines),
    noteField(recipe),
    h('button', {
      class: 'link danger',
      onclick: async () => {
        if (!await sure({ title: `${t('own.delete')}: ${find().name}`, detail: t('own.delete_confirm') })) return;
        location.hash = '#/recipes';
        change({ entity: 'recipes', entity_id: id, delete: true });
      },
    }, t('own.delete')));
  screen.refresh = draw;
  return screen;
}

// The staples chosen to restock, kept while the screen is open.
let restock = new Set();

// staplesScreen lists everything usually at home, by category, to choose what is running low.
export function staplesScreen(arg, { fresh }) {
  if (fresh) restock = new Set();
  const onList = new Set(state.data.items.filter((i) => !isChecked(i)).map((i) => i.product_id));
  const staples = state.data.products.filter((p) => isStaple(state.data, p)).sort((a, b) => a.name.localeCompare(b.name));
  const groups = state.data.categories.map((c) => ({ c, products: staples.filter((p) => p.category_id === c.id) })).filter((g) => g.products.length);
  const chosen = staples.filter((p) => restock.has(p.id) && !onList.has(p.id));
  const toggle = (p) => {
    restock.has(p.id) ? restock.delete(p.id) : restock.add(p.id);
    render();
  };
  const add = () => {
    let changes = [];
    for (const p of chosen) changes = [...changes, addToList(state.data, p, {})];
    restock = new Set();
    location.hash = '#/';
    change(...changes);
    toast(tn('staples.added', chosen.length));
  };

  return h('div', { class: 'screen staples' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/recipes' }, icon('back', 22), t('recipes.title'))),
    h('header', {}, h('h1', {}, t('staples.title')), h('p', { class: 'hint' }, t('staples.hint'))),
    groups.length === 0 && h('div', { class: 'empty' }, h('p', {}, t('staples.empty')), h('p', { class: 'hint' }, t('staples.empty_hint'))),
    groups.map((g) => h('section', {},
      h('h2', {}, g.c.name),
      h('ul', { class: 'card rows' }, g.products.map((p) => h('li', { class: 'ingredient' }, h('div', { class: 'pick' },
        h('input', {
          type: 'checkbox', id: `staple-${p.id}`, checked: restock.has(p.id) && !onList.has(p.id), disabled: onList.has(p.id),
          onchange: () => toggle(p),
        }),
        h('label', { class: 'grow name', for: `staple-${p.id}` }, p.name),
        onList.has(p.id) && h('span', { class: 'meta' }, t('staples.on_list')))))))),
    groups.length > 0 && h('div', { class: 'bottombar wide' },
      h('button', { class: 'button primary grow', disabled: chosen.length === 0, onclick: add }, tn('staples.add', chosen.length))));
}
