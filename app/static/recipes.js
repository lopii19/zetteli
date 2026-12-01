// The household's recipes in their folders, its own recipes and lists, its notes on recipes, the recipe sites it
// reads, and its staples to restock.

import { addToList, isChecked, isStaple, normalize } from './model.js';
import { api, ask, fail, h, icon, sure, t, toast, tn } from './ui.js';
import { change, path, render, state, sync } from './state.js';
import { cookedLine, planRecipe } from './plan.js';

// The recipes screen shows one group at a time: a folder, by its ID, a book or a site, by its name, or the household's own.
const ours = 'ours';
const shelf = { group: null, query: '' };

const host = (url) => new URL(url).hostname.replace(/^www\./, '');
// group is where a recipe shows: its folder, else its book, the site it came from, or the household's own.
const group = (r) => r.folder_id ?? (r.url ? r.book ?? host(r.url) : ours);
const folders = () => [...state.data.folders].sort((a, b) => a.name.localeCompare(b.name));
const groupName = (g) => state.data.folders.find((f) => f.id === g)?.name ?? (g === ours ? t('recipes.ours') : g);

export function recipesScreen() {
  const input = h('input', {
    type: 'search', autocomplete: 'off', placeholder: t('recipes.search'), 'aria-label': t('recipes.search'), value: shelf.query,
    oninput: () => { shelf.query = input.value; draw(); },
  });
  const chips = h('div', { class: 'chips' });
  const folderActions = h('div');
  const list = h('ul', { class: 'cards' });
  const sources = h('div');
  const empty = h('div', { class: 'empty' }, h('p', {}, t('recipes.empty')), h('p', { class: 'hint' }, t('recipes.empty_hint')));
  const folder = () => state.data.folders.find((f) => f.id === shelf.group) ?? null;
  function draw() {
    const groups = [...folders().map((f) => f.id), ...[...new Set(state.data.recipes.map(group))].filter((g) => !state.data.folders.some((f) => f.id === g))
      .sort((a, b) => (a === ours) - (b === ours) || a.localeCompare(b))];
    if (!groups.includes(shelf.group)) shelf.group = null;
    const planned = new Set(state.data.plan_entries.map((e) => e.recipe_id));
    const q = normalize(shelf.query);
    const shown = state.data.recipes
      .filter((r) => (!shelf.group || group(r) === shelf.group) && (!q || normalize([r.name, ...(r.ingredients ?? [])].join(' ')).includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    chips.replaceChildren(...[null, ...groups].map((g) => h('button', {
      class: 'chip', 'aria-pressed': String(shelf.group === g), onclick: () => { shelf.group = g; draw(); },
    }, g === null ? t('recipes.all') : groupName(g))),
    h('button', {
      class: 'chip dashed', 'aria-label': t('recipes.new_folder'),
      onclick: async () => {
        const r = await ask({ title: t('recipes.new_folder'), placeholder: t('recipes.folder_placeholder'), ok: t('action.add') });
        if (r.action !== 'ok' || !r.value) return;
        shelf.group = crypto.randomUUID();
        change({ entity: 'folders', entity_id: shelf.group, fields: { name: r.value } });
      },
    }, icon('plus', 18)));
    const f = folder();
    folderActions.replaceChildren(f ? h('button', {
      class: 'pill',
      onclick: async () => {
        const r = await ask({ title: t('recipes.edit_folder'), value: f.name, del: t('action.delete') });
        if (r.action === 'ok' && r.value) change({ entity: 'folders', entity_id: f.id, fields: { name: r.value } });
        if (r.action === 'delete' && await sure({ title: `${t('action.delete')}: ${f.name}`, detail: t('recipes.delete_folder') })) {
          change({ entity: 'folders', entity_id: f.id, delete: true });
        }
      },
    }, t('recipes.edit_folder')) : '');
    const staples = state.data.products.filter((p) => isStaple(state.data, p)).length;
    staplesCard.hidden = staples === 0;
    staplesCount.textContent = tn('staples.count', staples);
    list.replaceChildren(...shown.map((r) => {
      const sub = [!shelf.group && groups.length > 1 && groupName(group(r)), !r.url && t(`own.kind_${r.kind}`),
        r.note && t('recipes.with_note'), cookedLine(r)].filter(Boolean).join(' · ');
      return h('li', { class: 'result' },
        h('a', { class: 'grow', href: r.url ? `#/recipe/${r.id}` : `#/own/${r.id}` }, h('span', { class: 'name' }, r.name), sub && h('span', { class: 'sub' }, sub)),
        r.kind === 'list'
          ? h('a', { class: 'pill', href: `#/ingredients/r:${r.id}`, 'aria-label': t('recipes.to_list_name', { name: r.name }) }, t('recipes.to_list'))
          : planned.has(r.id)
            ? h('span', { class: 'planned' }, icon('check', 16), t('recipes.planned'))
            : h('button', { class: 'pill', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => planRecipe(r) }, t('recipes.plan')));
    }));
    empty.hidden = state.data.recipes.length > 0;
    sources.replaceChildren(state.household.role === 'admin' && state.data.sources.length > 0 ? sourcesSection() : '');
  }
  const staplesCount = h('span', { class: 'sub' });
  const staplesCard = h('a', { class: 'staples-card', href: '#/staples' },
    h('span', { class: 'round small' }, icon('home', 20)),
    h('span', { class: 'grow' }, h('span', { class: 'name' }, t('staples.title')), staplesCount),
    icon('chevron', 18));
  draw();
  const screen = h('div', { class: 'screen recipes' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/plan' }, icon('back', 22), t('plan.title')),
      h('button', {
        class: 'pill primary', 'aria-label': t('own.new'),
        onclick: async () => {
          const r = await ask({ title: t('own.new'), placeholder: t('own.name_placeholder'), ok: t('action.add') });
          if (r.action !== 'ok' || !r.value) return;
          const folderID = folder()?.id ?? null;
          if (/^https?:\/\//i.test(r.value)) {
            addLink(r.value, folderID);
            return;
          }
          const id = crypto.randomUUID();
          change({ entity: 'recipes', entity_id: id, fields: { name: r.value, kind: 'recipe', ingredients: [], folder_id: folderID } });
          location.hash = `#/own/${id}`;
        },
      }, icon('plus', 18), t('own.new_short'))),
    h('h1', {}, t('recipes.title')),
    staplesCard,
    h('label', { class: 'search' }, icon('search', 18), input),
    chips, folderActions, list, empty, sources);
  screen.refresh = draw;
  return screen;
}

// addLink adds the recipe at a link, into the folder shown. A recipe site's address adds all its recipes, which only
// the household's admins may.
async function addLink(url, folderID) {
  toast(t('recipes.source_loading'));
  let noRecipe;
  try {
    const { id } = await api('POST', path('/recipes'), { url });
    await sync();
    if (folderID) change({ entity: 'recipes', entity_id: id, fields: { folder_id: folderID } });
    toast(t('recipes.added', { name: state.data.recipes.find((r) => r.id === id)?.name ?? '' }));
    return;
  } catch (e) {
    if (e.message !== 'error.no_recipe' || state.household.role !== 'admin') {
      fail(e);
      return;
    }
    noRecipe = e;
  }
  try {
    const { id } = await api('POST', path('/sources'), { url });
    await sync();
    toast(tn('recipes.source_added', state.data.recipes.filter((r) => r.source_id === id).length));
  } catch (e) {
    fail(e.message === 'error.not_recipe_book' ? noRecipe : e);
  }
}

// sourcesSection lists the recipe sites whose recipes the household sees, to read again or remove.
function sourcesSection() {
  const count = (source) => state.data.recipes.filter((r) => r.source_id === source.id).length;
  const name = (s) => s.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return h('section', {},
    h('h2', {}, t('recipes.sources')),
    h('ul', { class: 'card rows' }, state.data.sources.map((s) => h('li', { class: 'row-field' },
      h('span', { class: 'grow source' }, name(s)),
      h('span', { class: 'meta' }, tn('recipes.source_recipes', count(s))),
      h('button', {
        class: 'icon', 'aria-label': t('recipes.refresh_source'),
        onclick: async () => {
          toast(t('recipes.source_loading'));
          try {
            await api('POST', path(`/sources/${s.id}/refresh`));
            await sync();
            toast(tn('recipes.source_added', count(s)));
          } catch (e) {
            fail(e);
          }
        },
      }, icon('refresh', 18)),
      h('button', {
        class: 'icon danger', 'aria-label': t('recipes.delete_source'),
        onclick: async () => {
          if (!await sure({ title: `${t('recipes.delete_source')}: ${name(s)}`, detail: tn('recipes.delete_source_confirm', count(s)) })) return;
          try {
            await api('DELETE', path(`/sources/${s.id}`));
            await sync();
          } catch (e) {
            fail(e);
          }
        },
      }, icon('trash', 18))))),
    h('p', { class: 'hint' }, t('recipes.sources_hint')));
}

// folderField chooses the folder a recipe shows in; without one, it shows under its book or site.
function folderField(recipe) {
  return h('div', { class: 'card rows' }, h('div', { class: 'row-field' }, h('label', { for: 'folder' }, t('recipes.folder')),
    h('select', { id: 'folder', onchange: (e) => change({ entity: 'recipes', entity_id: recipe.id, fields: { folder_id: e.target.value || null } }) },
      h('option', { value: '', selected: !recipe.folder_id }, '–'),
      folders().map((f) => h('option', { value: f.id, selected: f.id === recipe.folder_id }, f.name)))));
}

// recipeScreen shows a recipe from the web: its ingredients, the household's note and folder. Its content follows the site.
export function recipeScreen(id) {
  const recipe = state.data.recipes.find((r) => r.id === id && r.url);
  if (!recipe) {
    location.replace('#/recipes');
    return h('div');
  }
  const planned = state.data.plan_entries.some((e) => e.recipe_id === id);
  return h('div', { class: 'screen entry' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/recipes' }, icon('back', 22), t('recipes.title')),
      h('a', { class: 'pill', href: recipe.url, target: '_blank', rel: 'noopener' }, t('entry.on_site'), icon('external', 16)),
      !planned && h('button', { class: 'pill', onclick: () => { planRecipe(recipe); toast(t('own.planned')); } }, t('recipes.plan'))),
    h('header', {},
      h('h1', {}, recipe.name),
      h('p', { class: 'hint' }, [recipe.book ?? host(recipe.url), cookedLine(recipe)].filter(Boolean).join(' · '))),
    folderField(recipe),
    noteField(recipe),
    recipe.ingredients.length > 0 && h('section', {},
      h('h2', {}, t('entry.ingredients')),
      h('ul', { class: 'card rows' }, recipe.ingredients.map((text) => h('li', { class: 'row-field' }, h('span', { class: 'grow' }, text))))),
    !recipe.source_id && h('button', {
      class: 'link danger',
      onclick: async () => {
        if (!await sure({ title: `${t('own.delete')}: ${recipe.name}`, detail: t('own.delete_confirm') })) return;
        location.hash = '#/recipes';
        change({ entity: 'recipes', entity_id: id, delete: true });
      },
    }, t('own.delete')));
}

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
    folderField(recipe),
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
