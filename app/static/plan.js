// The plan: the week, what the household intends to cook, ready first, its ideas, and what it cooked.

import { bought, normalize, recipeCost } from './model.js';
import { api, day, fail, h, icon, locale, money, nav, t, toast, tn, today } from './ui.js';
import { change, path, render, state, sync, undoable } from './state.js';

// entryName is what an entry is called: its recipe's name, its text, or its link's site.
export function entryName(entry, recipe) {
  if (recipe) return recipe.name;
  if (entry.text) return entry.text;
  try {
    return new URL(entry.url).hostname.replace(/^www\./, '');
  } catch {
    return entry.url ?? '';
  }
}

// cookedLine says how often a recipe was cooked and when last: "3× gekocht, zuletzt Mo 2. Nov.".
export function cookedLine(recipe) {
  const dates = state.data.cooked.filter((c) => c.recipe_id === recipe.id).map((c) => c.date).sort();
  return dates.length ? t('plan.cooked_times', { n: dates.length, last: day(dates.at(-1)) }) : null;
}

// photo is a recipe's picture, which the server fetches from its site, or nothing when it has none or it fails.
export function photo(recipe, attrs = {}) {
  if (!recipe?.image) return null;
  return h('img', { src: path(`/recipes/${recipe.id}/image`), alt: '', loading: 'lazy', ...attrs, onerror: (e) => e.target.remove() });
}

// planRecipe puts a recipe into the plan as an idea.
export function planRecipe(recipe) {
  change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { recipe_id: recipe.id, state: 'idea', portions: recipe.portions } });
}

// planAgain puts what was cooked into the plan again: its recipe, or its name as a note when the recipe is gone.
function planAgain(cooked) {
  const recipe = state.data.recipes.find((r) => r.id === cooked.recipe_id);
  if (recipe) planRecipe(recipe);
  else change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { text: cooked.name, state: 'idea' } });
  toast(t('plan.planned_again', { name: cooked.name }));
}

export function cook(entry) {
  const recipe = state.data.recipes.find((r) => r.id === entry.recipe_id);
  undoable(t('plan.cook_name', { name: entryName(entry, recipe) }),
    { entity: 'cooked', entity_id: crypto.randomUUID(), fields: { recipe_id: entry.recipe_id, name: entryName(entry, recipe), date: today() } },
    { entity: 'plan_entries', entity_id: entry.id, delete: true });
}

// The screen keeps what is typed into its field, and the recipe site an address turned out to be.
export function planScreen(arg, kept) {
  const recipes = new Map(state.data.recipes.map((r) => [r.id, r]));
  const entries = [...state.data.plan_entries].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.created_at?.localeCompare(b.created_at ?? '') || 0);
  const week = weekOf(today());
  const end = week.at(-1);
  const sections = [
    ['plan.ready', entries.filter((e) => e.state === 'ready')],
    ['plan.this_week', entries.filter((e) => e.state === 'planned' && (!e.date || e.date <= end))],
    ['plan.later', entries.filter((e) => e.state === 'planned' && e.date > end)],
  ].filter(([, list]) => list.length);
  const ideas = entries.filter((e) => e.state === 'idea');
  const cooked = [...state.data.cooked].sort((a, b) => b.date.localeCompare(a.date));
  const busy = new Set(entries.filter((e) => e.state !== 'idea' && e.date).map((e) => e.date));

  const q = normalize(kept.q ?? '');
  const found = q && !/^https?:/.test(q) ? state.data.recipes.filter((r) => normalize(r.name).includes(q)).slice(0, 6) : [];
  // clear empties the field. It may keep its focus, so its text is set here.
  const clear = () => {
    kept.q = '';
    document.getElementById('idea').value = '';
  };
  const plan = (recipe) => {
    clear();
    planRecipe(recipe);
  };
  const asLink = (url) => {
    kept.site = null;
    change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { url, state: 'idea' } });
  };
  const admin = state.household.role === 'admin';
  const addSite = async (url) => {
    kept.site = null;
    render();
    toast(t('recipes.source_loading'));
    try {
      const { id } = await api('POST', path('/sources'), { url });
      await sync();
      toast(tn('recipes.source_added', state.data.recipes.filter((r) => r.source_id === id).length));
      location.hash = '#/recipes';
    } catch (e) {
      fail(e);
    }
  };
  // add takes what was typed: a note, or a link, which becomes a recipe when its page has one, a recipe site's offer
  // when it is one, and stays a link when it is neither or the phone is offline.
  const add = async (e) => {
    e.preventDefault();
    const text = (kept.q ?? '').trim();
    if (!text) return;
    clear();
    kept.site = null;
    if (!/^https?:\/\//i.test(text)) {
      change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { text, state: 'idea' } });
      return;
    }
    render();
    try {
      const { id } = await api('POST', path('/recipes'), { url: text });
      await sync();
      plan(state.data.recipes.find((r) => r.id === id));
    } catch (err) {
      if (err.message === 'error.no_recipe') {
        const { books } = await api('GET', path(`/sources/books?url=${encodeURIComponent(text)}`)).catch(() => ({}));
        if (books) {
          kept.site = { url: text, books };
          render();
          return;
        }
      } else if (state.online) {
        fail(err);
      }
      asLink(text);
    }
  };

  return h('div', { class: 'screen plan' },
    nav('plan', state.household),
    h('div', { class: 'topbar' },
      h('h1', {}, t('plan.title')),
      h('a', { class: 'pill', href: '#/recipes' }, icon('book', 20), t('recipes.title'))),
    h('ol', { class: 'week', 'aria-label': t('plan.this_week') }, week.map((d) => h('li', { class: d === today() ? 'today' : null, 'aria-current': d === today() ? 'date' : null },
      dayTile(d), busy.has(d) && h('span', { class: 'dot', 'aria-label': t('plan.something_planned') })))),
    sections.map(([title, list]) => h('section', {},
      h('h2', {}, [t(title), title === 'plan.this_week' && weekCost(list, recipes)].filter(Boolean).join(' · ')),
      h('ul', { class: 'cards' }, list.map((e) => row(e, recipes.get(e.recipe_id)))))),
    ideas.length > 0 && h('section', {},
      h('div', { class: 'section-head' }, h('h2', {}, t('plan.ideas')), h('span', { class: 'hint' }, ideas.length)),
      h('ul', { class: 'idea-cards' }, ideas.map((e) => ideaCard(e, recipes.get(e.recipe_id))))),
    entries.length === 0 && h('div', { class: 'empty' }, h('p', {}, t('plan.empty')), h('p', { class: 'hint' }, t('plan.empty_hint'))),
    cooked.length > 0 && h('a', { class: 'row card', href: '#/history' },
      h('span', { class: 'lines' },
        h('span', { class: 'name' }, t('plan.history')),
        h('span', { class: 'sub' }, tn('plan.history_sub', cooked.length, { name: cooked[0].name, day: day(cooked[0].date) }))),
      icon('chevron', 18)),
    h('div', { class: 'bottombar composer' },
      // A recipe site's address offers all its recipes, which only a household's admin may add, or the address as a link.
      kept.site && h('div', { class: 'site-card' },
        h('p', { class: 'name' }, t('plan.site_title')),
        h('p', { class: 'hint' }, tn('plan.site_books', kept.site.books.length, { site: new URL(kept.site.url).hostname, books: kept.site.books.join(', ') })),
        admin ? h('button', { class: 'pill primary', onclick: () => addSite(kept.site.url) }, t('plan.site_add')) : h('p', { class: 'hint' }, t('plan.site_admin')),
        h('button', { class: 'pill', onclick: () => asLink(kept.site.url) }, t('plan.site_link')),
        admin && h('p', { class: 'hint' }, t('plan.site_hint'))),
      h('ul', { class: 'cards suggestions' }, found.map((r) => h('li', { class: 'row card result' },
        h('span', { class: 'lines' }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, [r.book, cookedLine(r)].filter(Boolean).join(' · '))),
        h('button', { class: 'round small accent', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => plan(r) }, icon('plus', 20))))),
      h('form', { class: 'idea', onsubmit: add },
        h('input', {
          id: 'idea', autocomplete: 'off', enterkeyhint: 'done', placeholder: t('plan.placeholder'), 'aria-label': t('plan.add'), value: kept.q ?? '',
          oninput: (e) => { kept.q = e.target.value; render(); },
        }),
        h('button', { class: 'round small accent', 'aria-label': t('plan.add') }, icon('plus', 22)))));
}

// historyScreen is what the household cooked, newest first, to plan again or take out.
export function historyScreen() {
  const cooked = [...state.data.cooked].sort((a, b) => b.date.localeCompare(a.date));
  return h('div', { class: 'screen history' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/plan' }, icon('back', 22), t('plan.title'))),
    h('h1', {}, t('plan.history')),
    cooked.length === 0 && h('p', { class: 'hint' }, t('plan.history_empty')),
    cooked.length > 0 && h('ul', { class: 'card rows history-list' }, cooked.map((c) => h('li', { class: 'row-field' },
      h('span', { class: 'grow' }, c.name),
      h('span', { class: 'meta' }, day(c.date)),
      h('button', { class: 'icon', 'aria-label': t('plan.plan_again', { name: c.name }), onclick: () => planAgain(c) }, icon('plus', 18)),
      h('button', {
        class: 'icon', 'aria-label': t('plan.remove_cooked', { name: c.name }),
        onclick: () => undoable(t('undo.removed', { name: c.name }), { entity: 'cooked', entity_id: c.id, delete: true }),
      }, icon('trash', 18))))));
}

// weekOf is the days from Monday to Sunday of the week of an ISO date.
function weekOf(iso) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return Array.from({ length: 7 }, () => {
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    d.setDate(d.getDate() + 1);
    return day;
  });
}

// dayTile is a date as the plan shows it on its own: the weekday small above the day of the month.
export function dayTile(iso) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return [h('span', { class: 'dow' }, d.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '')), h('span', { class: 'dom' }, d.getDate())];
}

// cost is what an entry's recipe costs for the portions planned, or null while no ingredient has a price.
function cost(entry, recipe) {
  const c = recipe && recipeCost(state.data, recipe, state.household.currency, entry.portions ?? recipe.portions);
  return c?.total > 0 ? c : null;
}
const perPortion = (c) => c?.portion != null && t('cost.portion', { amount: money(c.portion, state.household.currency) });

// weekCost is what the recipes of entries cost together, as far as their ingredients have prices.
function weekCost(entries, recipes) {
  const sum = entries.reduce((a, e) => a + (cost(e, recipes.get(e.recipe_id))?.total ?? 0), 0);
  return sum > 0 && t('cost.about', { amount: money(sum, state.household.currency) });
}

// thumb is an entry's picture: its recipe's photo, or what it is, a recipe, a link or a note.
function thumb(entry, recipe, size = 26) {
  return h('span', { class: 'cover' }, icon(recipe ? 'fork' : entry.url ? 'link' : 'note', size), photo(recipe));
}

// ideaCard is an idea of the plan with its one next step: a recipe goes on the list, a link opens.
function ideaCard(entry, recipe) {
  const name = entryName(entry, recipe);
  const sub = recipe ? [recipe.minutes && t('plan.minutes', { n: recipe.minutes }), perPortion(cost(entry, recipe)), recipe.book].filter(Boolean).join(' · ')
    : t(entry.url ? 'plan.link' : 'plan.note');
  return h('li', { class: 'idea-card' },
    h('a', { href: `#/entry/${entry.id}` }, thumb(entry, recipe, 28), h('span', { class: 'name' }, name), h('span', { class: 'sub' }, sub)),
    recipe?.ingredients.length > 0 && h('a', { class: 'pill', href: `#/ingredients/${entry.id}`, 'aria-label': t('plan.plan_name', { name }) }, t('recipes.plan')),
    !recipe && entry.url && h('a', { class: 'pill', href: entry.url, target: '_blank', rel: 'noopener' }, t('plan.open')));
}

// when is a planned entry's day, or an empty one to choose it: tapping it opens the phone's date picker.
function when(entry, name) {
  const date = !!entry.date;
  return h('label', { class: date ? 'when set' : 'when' },
    date ? dayTile(entry.date) : icon('calendar', 20),
    h('input', {
      type: 'date', value: entry.date ?? '', 'aria-label': t('plan.date_for', { name }),
      onclick: (e) => e.target.showPicker?.(),
      onchange: (e) => change({ entity: 'plan_entries', entity_id: entry.id, fields: { date: e.target.value || null } }),
    }));
}

function row(entry, recipe) {
  const meta = [];
  if (recipe && entry.portions) meta.push(recipe.yield?.replace(/\d+([.,]\d+)?/, String(entry.portions)) ?? String(entry.portions));
  if (recipe?.minutes) meta.push(t('plan.minutes', { n: recipe.minutes }));
  const portion = perPortion(cost(entry, recipe));
  if (portion) meta.push(portion);
  if (!recipe && entry.url) meta.push(t('plan.link'));
  if (!recipe && !entry.url) meta.push(t('plan.note'));
  const progress = entry.state === 'planned' && bought(state.data, entry);
  if (progress && !progress.of) meta.push(t('plan.nothing_on_list'));
  return h('li', { class: 'row card entry', 'data-id': entry.id },
    entry.state !== 'idea' && when(entry, entryName(entry, recipe)),
    h('span', { class: 'thumb' }, thumb(entry, recipe, 22)),
    h('a', { class: 'lines', href: `#/entry/${entry.id}` },
      h('span', { class: 'name' }, entryName(entry, recipe)),
      h('span', { class: 'sub' }, meta.join(' · ')),
      progress?.of > 0 && h('span', { class: 'progress' },
        h('progress', { max: progress.of, value: progress.bought }),
        tn('plan.bought', progress.of, { bought: progress.bought }))),
    // A ready entry's next step is cooking it; a planned one waits for the shopping.
    h('span', { class: 'actions' },
      entry.state === 'ready' && h('button', {
        class: 'pill primary', 'aria-label': t('plan.cook_name', { name: entryName(entry, recipe) }),
        onclick: () => cook(entry),
      }, t('plan.cooked'))));
}
