// The household's recipes in their folders, its own recipes and lists, its notes on recipes, and its staples to
// restock.

import { addToList, isChecked, isStaple, normalize, recipePicks } from './model.js';
import { api, ask, fail, h, icon, locale, money, motion, nav, openSheet, t, toast, tn, today } from './ui.js';
import { change, path, render, state, sync } from './state.js';
import { status } from './list.js';
import { isPlanned, photo, planRecipe, tile, tone } from './plan.js';

// The recipes screen shows one group at a time: a folder, by its ID, a book or a site, by its name, or the household's own.
const ours = 'ours';
const shelf = { group: null, query: '' };

const host = (url) => new URL(url).hostname.replace(/^(www|vm|vt)\./, '');
// group is where a recipe shows: its folder, else its book or the household's own. A link's recipe in no folder shows
// in none, only under all.
const group = (r) => r.folder_id ?? (r.url ? r.book ?? null : ours);
const folders = () => [...state.data.folders].sort((a, b) => a.name.localeCompare(b.name));
const groupName = (g) => state.data.folders.find((f) => f.id === g)?.name ?? (g === ours ? t('recipes.ours') : g);

// pick is a suggested recipe: what it costs a portion, how long it takes and when it was last cooked, as badges.
function pick({ recipe, portion, days, cheap, quick, due }) {
  const ago = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const badge = (text, good) => h('span', { class: good ? 'badge good' : 'badge' }, text);
  return h('li', { class: 'row card pick', 'data-id': recipe.id },
    h('span', { class: 'thumb' }, h('span', { class: 'cover', 'data-tone': tone(recipe) }, icon('book', 22), photo(recipe))),
    h('a', { class: 'lines', href: `#/recipe/${recipe.id}` },
      h('span', { class: 'name' }, recipe.name),
      h('span', { class: 'badges' },
        portion != null && badge(money(portion, state.household.currency), cheap),
        recipe.minutes > 0 && badge(t('plan.minutes', { n: recipe.minutes }), quick),
        days != null && badge(days < 14 ? ago.format(-days, 'day') : ago.format(-Math.round(days / 7), 'week'), due))),
    isPlanned(recipe)
      ? h('span', { class: 'done-mark' }, icon('check', 16), t('recipes.planned'))
      : h('button', { class: 'pill', 'aria-label': t('plan.add_recipe', { name: recipe.name }), onclick: () => planRecipe(recipe) }, t('recipes.to_plan')));
}

// The screen keeps its suggestions while it is open, so that planning one does not put another under the finger.
export function recipesScreen(arg, kept) {
  const groups = [...folders().map((f) => f.id), ...[...new Set(state.data.recipes.map(group))].filter((g) => g && !state.data.folders.some((f) => f.id === g))
    .sort((a, b) => (a === ours) - (b === ours) || a.localeCompare(b))];
  if (!groups.includes(shelf.group)) shelf.group = null;
  const planned = new Set(state.data.plan_entries.map((e) => e.recipe_id));
  const q = normalize(shelf.query);
  const shown = state.data.recipes
    .filter((r) => (!shelf.group || group(r) === shelf.group) && (!q || normalize([r.name, ...(r.ingredients ?? [])].join(' ')).includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!kept.picks?.length) kept.picks = recipePicks(state.data, state.household.currency, today());
  const picks = !q && !shelf.group ? kept.picks.map((p) => ({ ...p, recipe: state.data.recipes.find((r) => r.id === p.recipe.id) })).filter((p) => p.recipe) : [];
  return h('div', { class: 'screen recipes' },
    nav('recipes', state.household),
    h('h1', {}, t('recipes.title')),
    status(true),
    h('label', { class: 'search' }, icon('search', 18), h('input', {
      type: 'search', autocomplete: 'off', placeholder: t('recipes.search'), 'aria-label': t('recipes.search'), value: shelf.query,
      oninput: (e) => { shelf.query = e.target.value; render(); },
    })),
    h('div', { class: 'chips' }, (groups.length > 1 ? [null, ...groups] : []).map((g) => h('button', {
      class: 'chip', 'aria-pressed': String(shelf.group === g), onclick: () => { shelf.group = g; render(); },
    }, g === null ? t('recipes.all') : groupName(g)))),
    picks.length > 0 && h('section', {}, h('h2', {}, t('recipes.suggestions')), h('ul', { class: 'cards' }, picks.map(pick))),
    h('ul', { class: 'recipe-grid' }, shown.map((r) => {
      const sub = [r.minutes && t('plan.minutes', { n: r.minutes }),
        !shelf.group && groups.length > 1 && groupName(group(r) ?? host(r.url)), r.note && t('recipes.with_note')].filter(Boolean).join(' · ');
      return tile({
        href: `#/recipe/${r.id}`, cover: h('span', { class: 'cover', 'data-tone': tone(r) }, icon('book', 28), photo(r)),
        name: r.name, sub, id: r.id,
        action: planned.has(r.id)
            ? h('span', { class: 'planned corner' }, icon('check', 14), t('recipes.planned'))
            : h('button', { class: 'pill corner', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => planRecipe(r) }, t('recipes.to_plan')),
      });
    })),
    h('div', { class: 'empty', hidden: state.data.recipes.length > 0 }, h('p', {}, t('recipes.empty')), h('p', { class: 'hint' }, t('recipes.empty_hint'))),
    state.data.recipes.length > 0 && shown.length === 0 && h('div', { class: 'empty' }, h('p', {}, t('recipes.empty_view'))),
    h('div', { class: 'bottombar' }, h('button', {
      class: 'fab', 'aria-label': t('own.new'),
      onclick: () => newRecipe(state.data.folders.find((f) => f.id === shelf.group)?.id ?? null),
    }, icon('plus', 28))));
}

// isLink is whether what is typed is an address, also one without its scheme, "www.chefkoch.de/rezepte/1"; address
// is that with its scheme.
export const isLink = (text) => /^(https?:\/\/|www\.)/i.test(text);
const address = (text) => text.trim().replace(/^(?=www\.)/i, 'https://');

// folderTaken is whether a folder other than except has the name, as the server compares them.
export const folderTaken = (name, except) => state.data.folders.some((f) => f.id !== except?.id && f.name.trim().toLowerCase() === name.trim().toLowerCase());

// askFolder asks for a new folder's name and refuses one a folder has: the server would take it for that folder.
export const askFolder = () => ask({
  title: t('recipes.new_folder'), placeholder: t('recipes.folder_placeholder'), ok: t('action.add'),
  refuse: (name) => (folderTaken(name) ? t('error.duplicate') : ''),
});

// newRecipe is the sheet that adds a recipe, from the recipes screen or a link typed on the plan. A name makes one of
// the household's own. A link fetches the recipe there and shows it before it is kept: closing the sheet takes out a
// recipe only the preview brought. A recipe site's address adds all its recipes, which only the household's admins may.
// A link that is neither, or can't be read offline, can go into the plan as a link. It goes into the folder chosen.
export function newRecipe(shown, text = '') {
  const admin = state.household.role === 'admin';
  let folderID = shown;
  let asked = '';
  let found = null;
  let books = null;
  let problem = null;
  let loading = false;
  let kept = false;
  let leaving = false;
  let timer;
  // The found recipe's name, to change before it is kept.
  let nameInput = null;
  // The folders that are made only when the recipe is kept: the one of the link's site, while no folder is called
  // that, and the one named here. auto is the folder the link chose, which goes with the link.
  let siteFolder = null;
  let ownFolder = null;
  let auto = null;
  const site = 'site';
  const own = 'own';
  const input = h('input', {
    id: 'new-recipe', autocomplete: 'off', placeholder: t('own.name_placeholder'), value: text,
    oninput: () => {
      clearTimeout(timer);
      // What a link brought goes with the link: a name typed in its place is a recipe of its own.
      if (asked && !isLink(input.value.trim())) {
        drop();
        asked = '';
      }
      timer = setTimeout(look, 500);
      draw();
    },
  });
  const preview = h('div', { 'aria-live': 'polite' });
  const folderRow = h('div', { class: 'chips wrap', role: 'group', 'aria-labelledby': 'new-recipe-folder' });
  const folderSection = h('div', { class: 'folders' }, h('span', { class: 'hint', id: 'new-recipe-folder' }, t('recipes.in_folder')), folderRow);
  const buttons = h('div', { class: 'buttons' });
  const dialog = h('dialog', { class: 'sheet bottom new-recipe' },
    h('form', { onsubmit: (e) => { e.preventDefault(); save(false); } },
      h('div', { class: 'sheet-head' },
        h('h2', {}, t('recipes.new_title')),
        h('button', { type: 'button', class: 'link', onclick: () => leave() }, t('action.cancel'))),
      h('label', { class: 'hint', for: 'new-recipe' }, t('recipes.name_or_link')),
      input, preview, folderSection, buttons,
      h('p', { class: 'hint' }, t('recipes.new_hint'))));

  // drop takes out the recipe a link brought only for the preview.
  const drop = () => {
    if (found?.created && !kept) change({ entity: 'recipes', entity_id: found.id, delete: true });
    found = null;
    nameInput = null;
    siteFolder = null;
    if (folderID === auto) folderID = shown;
    auto = null;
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
      const answer = await api('POST', path('/recipes'), { url: address(text) });
      await sync();
      found = answer;
      const recipe = state.data.recipes.find((r) => r.id === answer.id);
      nameInput = h('input', { class: 'name', autocomplete: 'off', 'aria-label': t('own.name'), value: recipe?.name ?? '' });
      // The recipe goes where it is, else where the sheet was opened, else into its site's folder.
      if (recipe?.folder_id) folderID = recipe.folder_id;
      else if (recipe && !folderID) {
        folderID = auto = folders().find((f) => f.name === host(recipe.url))?.id ?? site;
        if (auto === site) siteFolder = host(recipe.url);
      }
      if (asked !== text || !dialog.open) drop();
    } catch (e) {
      if (e.message === 'error.no_recipe') {
        ({ books } = await api('GET', path(`/sources/books?url=${encodeURIComponent(address(text))}`)).catch(() => ({ books: null })));
      }
      if (!books) problem = e;
    }
    loading = false;
    draw();
    // What the link brought rises into the sheet, and the folder it chose pops.
    preview.firstElementChild?.animate([{ opacity: 0, transform: 'translateY(8px)' }, {}], { duration: motion(200), easing: 'ease-out' });
    if (auto) folderRow.querySelector('[aria-pressed="true"]')?.animate([{ transform: 'scale(0.8)' }, { transform: 'scale(1.1)', offset: 0.6 }, {}], motion(300));
  }

  function draw() {
    const text = input.value.trim();
    const link = isLink(text);
    const recipe = link && found && state.data.recipes.find((r) => r.id === found.id);
    preview.replaceChildren(...[
      link && loading ? h('div', { class: 'preview' }, h('span', { class: 'hint' }, t('recipes.reading')))
      : recipe ? [h('div', { class: 'preview' },
        h('span', { class: 'cover', 'data-tone': tone(recipe) }, icon('fork', 24), photo(recipe)),
        h('span', { class: 'lines' },
          h('span', { class: 'found' }, icon('check', 14), t(found.created ? 'recipes.found' : 'recipes.known')),
          nameInput,
          h('span', { class: 'sub' }, [host(recipe.url), recipe.minutes && t('plan.minutes', { n: recipe.minutes }),
            recipe.ingredients.length > 0 && tn('recipes.ingredient_count', recipe.ingredients.length),
            recipe.steps?.length ? tn('recipes.step_count', recipe.steps.length) : t('recipes.no_steps')].filter(Boolean).join(' · ')))),
        !recipe.steps?.length && h('p', { class: 'hint' }, t('recipes.no_steps_hint'))]
      : link && books ? h('div', { class: 'preview' }, h('span', { class: 'lines' },
        h('span', { class: 'name' }, t('plan.site_title')),
        h('span', { class: 'sub' }, tn('plan.site_books', books.length, { site: host(address(text)), books: books.join(', ') })),
        h('span', { class: 'sub' }, t(admin ? 'plan.site_hint' : 'plan.site_admin'))))
      : link && problem ? h('div', { class: 'preview' }, h('span', { class: 'hint' }, t(problem.message?.startsWith('error.') ? problem.message : 'error.network')))
      : ''].flat().filter(Boolean));
    folderSection.hidden = link && !!(books || problem);
    folderRow.replaceChildren(
      ...[{ id: null, name: t('recipes.no_folder') }, ...folders(), siteFolder && { id: site, name: siteFolder }, ownFolder && { id: own, name: ownFolder }].filter(Boolean).map((f) => h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(f.id === folderID), onclick: () => { folderID = f.id; draw(); },
      }, f.name)),
      h('button', {
        type: 'button', class: 'chip dashed', 'aria-label': t('recipes.new_folder'),
        onclick: async () => {
          const r = await askFolder();
          if (r.action !== 'ok' || !r.value) return;
          ownFolder = r.value;
          folderID = own;
          draw();
        },
      }, icon('plus', 18)));
    const ready = text && (!link || recipe);
    const asLink = h('button', { type: 'button', onclick: planLink }, t('plan.site_link'));
    buttons.replaceChildren(...(link && books ? [asLink, admin && h('button', { type: 'button', class: 'primary', onclick: addSite }, t('plan.site_add'))]
      // What is no address at all is no link to plan either.
      : link && problem ? [problem.message !== 'error.invalid' && asLink]
        : [h('button', { type: 'submit', disabled: !ready }, t('action.save')),
          h('button', { type: 'button', class: 'primary', disabled: !ready, onclick: () => save(true) }, t('recipes.save_plan'))]).filter(Boolean));
  }

  function save(andPlan) {
    const text = input.value.trim();
    if (leaving || !text || (isLink(text) && !found)) return;
    const recipe = isLink(text) && state.data.recipes.find((r) => r.id === found.id);
    kept = true;
    const changes = [];
    const made = { [site]: siteFolder, [own]: ownFolder }[folderID];
    if (made) {
      folderID = crypto.randomUUID();
      changes.push({ entity: 'folders', entity_id: folderID, fields: { name: made } });
    }
    if (recipe) {
      const name = nameInput.value.trim() || recipe.name;
      const fields = { ...(name !== recipe.name && { name }), ...((recipe.folder_id ?? null) !== folderID && { folder_id: folderID }) };
      if (Object.keys(fields).length) changes.push({ entity: 'recipes', entity_id: recipe.id, fields });
      if (changes.length) change(...changes);
      if (andPlan) planRecipe(recipe);
      toast(t(andPlan ? 'plan.planned_again' : found.created ? 'recipes.added' : 'done.saved', { name }));
      // The recipe's tile glows once the sheet is gone, to show where it went.
      leave(() => {
        const tile = document.querySelector(`.recipe[data-id="${recipe.id}"]`);
        const glow = 'color-mix(in srgb, var(--accent) 28%, var(--card))';
        tile?.scrollIntoView({ block: 'nearest', behavior: motion(1) ? 'smooth' : 'auto' });
        tile?.animate([{ background: glow }, { background: glow, offset: 0.3 }, {}], motion(900));
      });
      return;
    }
    const id = crypto.randomUUID();
    change(...changes, { entity: 'recipes', entity_id: id, fields: { name: text, ingredients: [], folder_id: folderID } });
    if (andPlan) planRecipe({ id, portions: null });
    leave(() => { location.hash = `#/recipe/${id}`; });
  }

  // leave lets the sheet sink and the page behind it come back before the sheet is closed, and then does what follows.
  function leave(then) {
    if (leaving) return;
    leaving = true;
    dialog.animate({ opacity: [1, 0] }, { pseudoElement: '::backdrop', duration: motion(250), fill: 'forwards' });
    dialog.animate([{}, { transform: 'translateY(100%)' }], { duration: motion(250), easing: 'ease-in', fill: 'forwards' }).onfinish = () => {
      dialog.close();
      then?.();
    };
  }

  function planLink() {
    kept = true;
    leave();
    const url = address(input.value);
    change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { url, state: 'idea', added_by: state.me?.id } });
    toast(t('plan.planned_again', { name: host(url) }));
  }

  async function addSite() {
    kept = true;
    leave();
    toast(t('recipes.source_loading'));
    try {
      const { id } = await api('POST', path('/sources'), { url: address(input.value) });
      await sync();
      toast(tn('recipes.source_added', state.data.recipes.filter((r) => r.source_id === id).length));
    } catch (e) {
      fail(e);
    }
  }

  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    leave();
  });
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    drop();
    dialog.remove();
  });
  draw();
  openSheet(dialog);
  input.focus();
  if (text) look();
}

// folderChips put a recipe into one of the household's folders, or a new one; the chosen one tapped again takes it out.
// While there is no folder, the button that makes one says so.
export function folderChips(recipe) {
  const put = (id) => change({ entity: 'recipes', entity_id: recipe.id, fields: { folder_id: id } });
  const none = folders().length === 0;
  return h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('recipes.folder') },
    folders().map((f) => h('button', {
      class: 'chip', 'aria-pressed': String(f.id === recipe.folder_id), onclick: () => put(f.id === recipe.folder_id ? null : f.id),
    }, f.name)),
    h('button', {
      class: none ? 'chip dashed wide' : 'chip dashed', 'aria-label': t('recipes.new_folder'),
      onclick: async () => {
        const r = await askFolder();
        if (r.action !== 'ok' || !r.value) return;
        const id = crypto.randomUUID();
        change({ entity: 'folders', entity_id: id, fields: { name: r.value } }, { entity: 'recipes', entity_id: recipe.id, fields: { folder_id: id } });
      },
    }, icon('plus', 18), none && t('recipes.new_folder')));
}

// noteField is the household's note on a recipe, its own or a site's, or on a plan entry that is a link or free text.
export function noteField(entity, row) {
  return h('section', {},
    h('h2', {}, h('label', { for: 'note' }, t('recipes.note'))),
    h('textarea', {
      id: 'note', class: 'note', rows: 3, placeholder: t(entity === 'recipes' ? 'recipes.note_placeholder' : 'entry.note_placeholder'), value: row.note ?? '',
      onchange: (e) => change({ entity, entity_id: row.id, fields: { note: e.target.value.trim() } }),
    }));
}

// staplesScreen lists everything usually at home, by category, to choose what is running low. It keeps the staples
// chosen to restock.
export function staplesScreen(arg, kept) {
  const restock = kept.restock ??= new Set();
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
    location.hash = '#/';
    change(...changes);
    toast(tn('staples.added', chosen.length));
  };

  return h('div', { class: 'screen staples' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/' }, icon('back', 22), t('list.title'))),
    h('header', {}, h('h1', {}, t('staples.title')), h('p', { class: 'hint' }, t('staples.hint'))),
    groups.length === 0 && h('div', { class: 'empty' }, h('p', {}, t('staples.empty')), h('p', { class: 'hint' }, t(state.household.role === 'admin' ? 'staples.empty_hint' : 'staples.empty_hint_member'))),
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
      h('button', { class: 'button primary grow', disabled: chosen.length === 0, onclick: add }, chosen.length ? tn('staples.add', chosen.length) : t('staples.add_none'))));
}
