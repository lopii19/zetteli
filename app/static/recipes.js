// The household's recipes in their folders, its own recipes and lists, its notes on recipes, and its staples to
// restock.

import { addToList, isChecked, isStaple, normalize } from './model.js';
import { api, ask, fail, h, icon, sure, t, toast, tn } from './ui.js';
import { change, path, render, state, sync } from './state.js';
import { cookedLine, photo, planRecipe } from './plan.js';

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
  const list = h('ul', { class: 'recipe-grid' });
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
    chips.replaceChildren(...(groups.length > 1 ? [null, ...groups] : []).map((g) => h('button', {
      class: 'chip', 'aria-pressed': String(shelf.group === g), onclick: () => { shelf.group = g; draw(); },
    }, g === null ? t('recipes.all') : groupName(g))));
    const staples = state.data.products.filter((p) => isStaple(state.data, p)).length;
    staplesCard.hidden = staples === 0;
    staplesCount.textContent = tn('staples.count', staples);
    list.replaceChildren(...shown.map((r) => {
      const sub = [!r.url && t(`own.kind_${r.kind}`), r.minutes && t('plan.minutes', { n: r.minutes }),
        !shelf.group && groups.length > 1 && groupName(group(r)), r.note && t('recipes.with_note')].filter(Boolean).join(' · ');
      return h('li', { class: 'recipe' },
        h('a', { href: `#/recipe/${r.id}` },
          h('span', { class: 'cover' }, icon(r.kind === 'list' ? 'list' : 'book', 28), photo(r)),
          h('span', { class: 'name' }, r.name),
          sub && h('span', { class: 'sub' }, sub)),
        r.kind === 'list'
          ? h('a', { class: 'round small accent corner', href: `#/ingredients/r:${r.id}`, 'aria-label': t('recipes.to_list_name', { name: r.name }) }, icon('arrowright', 20))
          : planned.has(r.id)
            ? h('span', { class: 'planned corner' }, icon('check', 14), t('recipes.planned'))
            : h('button', { class: 'round small accent corner', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => planRecipe(r) }, icon('plus', 20)));
    }));
    empty.hidden = state.data.recipes.length > 0;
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
        onclick: () => newRecipe(folder()?.id ?? null),
      }, icon('plus', 18), t('own.new_short'))),
    h('h1', {}, t('recipes.title')),
    staplesCard,
    h('label', { class: 'search' }, icon('search', 18), input),
    chips, list, empty);
  screen.refresh = draw;
  return screen;
}

const isLink = (text) => /^https?:\/\//i.test(text);

// newRecipe is the sheet that adds a recipe. A name makes one of the household's own. A link fetches the recipe there
// and shows it before it is kept: closing the sheet takes out a recipe only the preview brought. A recipe site's
// address adds all its recipes, which only the household's admins may. It goes into the folder chosen.
function newRecipe(shown) {
  const admin = state.household.role === 'admin';
  let folderID = shown;
  let asked = '';
  let found = null;
  let books = null;
  let problem = null;
  let loading = false;
  let kept = false;
  let timer;
  const input = h('input', {
    id: 'new-recipe', autocomplete: 'off', placeholder: t('own.name_placeholder'),
    oninput: () => {
      clearTimeout(timer);
      timer = setTimeout(look, 500);
      draw();
    },
  });
  const preview = h('div', { 'aria-live': 'polite' });
  const folderRow = h('div', { class: 'chips wrap', role: 'group', 'aria-labelledby': 'new-recipe-folder' });
  const folderSection = h('div', { class: 'folders' }, h('span', { class: 'hint', id: 'new-recipe-folder' }, t('recipes.in_folder')), folderRow);
  const buttons = h('div', { class: 'buttons' });
  const dialog = h('dialog', { class: 'sheet new-recipe' },
    h('form', { onsubmit: (e) => { e.preventDefault(); save(false); } },
      h('div', { class: 'sheet-head' },
        h('h2', {}, t('recipes.new_title')),
        h('button', { type: 'button', class: 'link', onclick: () => dialog.close() }, t('action.cancel'))),
      h('label', { class: 'hint', for: 'new-recipe' }, t('recipes.name_or_link')),
      input, preview, folderSection, buttons,
      h('p', { class: 'hint' }, t('recipes.new_hint'))));

  // drop takes out the recipe a link brought only for the preview.
  const drop = () => {
    if (found?.created && !kept) change({ entity: 'recipes', entity_id: found.id, delete: true });
    found = null;
  };

  async function look() {
    const text = input.value.trim();
    if (!isLink(text) || text === asked) return;
    drop();
    asked = text;
    books = null;
    problem = null;
    loading = true;
    draw();
    try {
      const answer = await api('POST', path('/recipes'), { url: text });
      await sync();
      found = answer;
      const recipe = state.data.recipes.find((r) => r.id === answer.id);
      if (!answer.created && recipe?.folder_id) folderID = recipe.folder_id;
      if (asked !== text || !dialog.open) drop();
    } catch (e) {
      if (e.message === 'error.no_recipe') {
        ({ books } = await api('GET', path(`/sources/books?url=${encodeURIComponent(text)}`)).catch(() => ({ books: null })));
      }
      if (!books) problem = e;
    }
    loading = false;
    draw();
  }

  function draw() {
    const text = input.value.trim();
    const link = isLink(text);
    const recipe = link && found && state.data.recipes.find((r) => r.id === found.id);
    preview.replaceChildren(
      link && loading ? h('div', { class: 'preview' }, h('span', { class: 'hint' }, t('recipes.reading')))
      : recipe ? h('div', { class: 'preview' },
        h('span', { class: 'cover' }, icon('fork', 24), photo(recipe)),
        h('span', { class: 'grow' },
          h('span', { class: 'found' }, icon('check', 14), t('recipes.found')),
          h('span', { class: 'name' }, recipe.name),
          h('span', { class: 'sub' }, [host(recipe.url), recipe.minutes && t('plan.minutes', { n: recipe.minutes }),
            recipe.ingredients.length > 0 && tn('recipes.ingredient_count', recipe.ingredients.length)].filter(Boolean).join(' · '))))
      : link && books ? h('div', { class: 'preview' }, h('span', { class: 'grow' },
        h('span', { class: 'name' }, t('plan.site_title')),
        h('span', { class: 'sub' }, tn('plan.site_books', books.length, { site: host(text), books: books.join(', ') })),
        h('span', { class: 'sub' }, t(admin ? 'plan.site_hint' : 'plan.site_admin'))))
      : link && problem ? h('div', { class: 'preview' }, h('span', { class: 'hint' }, t(problem.message?.startsWith('error.') ? problem.message : 'error.network')))
      : '');
    folderSection.hidden = link && !!books;
    folderRow.replaceChildren(
      ...[{ id: null, name: t('recipes.no_folder') }, ...folders()].map((f) => h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(f.id === folderID), onclick: () => { folderID = f.id; draw(); },
      }, f.name)),
      h('button', {
        type: 'button', class: 'chip dashed', 'aria-label': t('recipes.new_folder'),
        onclick: async () => {
          const r = await ask({ title: t('recipes.new_folder'), placeholder: t('recipes.folder_placeholder'), ok: t('action.add') });
          if (r.action !== 'ok' || !r.value) return;
          folderID = crypto.randomUUID();
          change({ entity: 'folders', entity_id: folderID, fields: { name: r.value } });
          draw();
        },
      }, icon('plus', 18)));
    const ready = text && (!link || recipe);
    buttons.replaceChildren(...(link && books
      ? [admin && h('button', { type: 'button', class: 'primary grow', onclick: addSite }, t('plan.site_add'))]
      : [h('button', { type: 'submit', disabled: !ready }, t('action.save')),
        h('button', { type: 'button', class: 'primary grow', disabled: !ready, onclick: () => save(true) }, t('recipes.save_plan'))]));
  }

  function save(andPlan) {
    const text = input.value.trim();
    if (!text || (isLink(text) && !found)) return;
    const recipe = isLink(text) && state.data.recipes.find((r) => r.id === found.id);
    kept = true;
    dialog.close();
    if (recipe) {
      if ((recipe.folder_id ?? null) !== folderID) change({ entity: 'recipes', entity_id: recipe.id, fields: { folder_id: folderID } });
      if (andPlan) planRecipe(recipe);
      toast(t(andPlan ? 'plan.planned_again' : 'recipes.added', { name: recipe.name }));
      return;
    }
    const id = crypto.randomUUID();
    change({ entity: 'recipes', entity_id: id, fields: { name: text, kind: 'recipe', ingredients: [], folder_id: folderID } });
    if (andPlan) planRecipe({ id, portions: null });
    location.hash = `#/recipe/${id}`;
  }

  async function addSite() {
    kept = true;
    dialog.close();
    toast(t('recipes.source_loading'));
    try {
      const { id } = await api('POST', path('/sources'), { url: input.value.trim() });
      await sync();
      toast(tn('recipes.source_added', state.data.recipes.filter((r) => r.source_id === id).length));
    } catch (e) {
      fail(e);
    }
  }

  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    drop();
    dialog.remove();
  });
  draw();
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
}

// folderChips put a recipe into one of the household's folders, or a new one; the chosen one tapped again takes it out.
function folderChips(recipe) {
  const put = (id) => change({ entity: 'recipes', entity_id: recipe.id, fields: { folder_id: id } });
  return h('section', {},
    h('h2', {}, t('recipes.folder')),
    h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('recipes.folder') },
      folders().map((f) => h('button', {
        class: 'chip', 'aria-pressed': String(f.id === recipe.folder_id), onclick: () => put(f.id === recipe.folder_id ? null : f.id),
      }, f.name)),
      h('button', {
        class: 'chip dashed', 'aria-label': t('recipes.new_folder'),
        onclick: async () => {
          const r = await ask({ title: t('recipes.new_folder'), placeholder: t('recipes.folder_placeholder'), ok: t('action.add') });
          if (r.action !== 'ok' || !r.value) return;
          const id = crypto.randomUUID();
          change({ entity: 'folders', entity_id: id, fields: { name: r.value } }, { entity: 'recipes', entity_id: recipe.id, fields: { folder_id: id } });
        },
      }, icon('plus', 18))));
}

// recipeScreen shows a recipe: the household's own to edit, or one from the web as its site has it.
export function recipeScreen(id) {
  const recipe = state.data.recipes.find((r) => r.id === id);
  if (!recipe) {
    location.replace('#/recipes');
    return h('div');
  }
  return recipe.url ? webScreen(recipe) : ownScreen(id);
}

// webScreen shows a recipe from the web: its content follows the site, its folder and note are the household's.
// Editing it makes it the household's own.
function webScreen(recipe) {
  const planned = state.data.plan_entries.some((e) => e.recipe_id === recipe.id);
  const site = recipe.book ?? host(recipe.url);
  return h('div', { class: 'screen entry' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/recipes' }, icon('back', 22), t('recipes.title')),
      h('button', {
        class: 'pill',
        onclick: async () => {
          if (!await sure({ title: t('recipes.edit_title', { name: recipe.name }), detail: t('recipes.edit_detail', { site }), ok: t('recipes.edit') })) return;
          try {
            await api('POST', path(`/recipes/${recipe.id}/own`));
            await sync();
          } catch (e) {
            fail(e);
          }
        },
      }, t('recipes.edit'))),
    photo(recipe, { class: 'hero' }),
    h('header', {},
      h('h1', {}, recipe.name),
      h('p', { class: 'hint' },
        h('a', { class: 'link', href: recipe.url, target: '_blank', rel: 'noopener' }, site, icon('external', 14)),
        cookedLine(recipe) && ` · ${cookedLine(recipe)}`)),
    folderChips(recipe),
    recipe.ingredients.length > 0 && h('section', {},
      h('h2', {}, t('entry.ingredients')),
      h('ul', { class: 'card rows' }, recipe.ingredients.map((text) => h('li', { class: 'row-field' }, h('span', { class: 'grow' }, text))))),
    noteField(recipe),
    !recipe.source_id && h('button', {
      class: 'link danger',
      onclick: async () => {
        if (!await sure({ title: `${t('own.delete')}: ${recipe.name}`, detail: t('own.delete_confirm') })) return;
        location.hash = '#/recipes';
        change({ entity: 'recipes', entity_id: recipe.id, delete: true });
      },
    }, t('own.delete')),
    !planned && h('div', { class: 'bottombar wide' },
      h('button', { class: 'button primary grow', onclick: () => { planRecipe(recipe); toast(t('own.planned')); } }, icon('plus', 20), t('recipes.to_plan'))));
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

// ownScreen edits one of the household's own recipes or lists: its name, its lines, its folder and its note.
function ownScreen(id) {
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
  let folder = h('section');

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
    const chips = folderChips(recipe);
    folder.replaceWith(chips);
    folder = chips;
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
    photo(recipe, { class: 'hero' }),
    h('input', {
      class: 'title-field', value: recipe.name, required: true, 'aria-label': t('own.name'),
      onchange: (e) => e.target.value.trim() && save({ name: e.target.value.trim() }),
    }),
    kind,
    portionsRow,
    folder,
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
