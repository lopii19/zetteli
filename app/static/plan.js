// The plan: what the household intends to cook, ready first, and what it cooked.

import { bought, normalize } from './model.js';
import { api, day, fail, h, icon, locale, nav, sure, t, toast, tn, today } from './ui.js';
import { change, path, state, sync } from './state.js';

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
  change(
    { entity: 'cooked', entity_id: crypto.randomUUID(), fields: { recipe_id: entry.recipe_id, name: entryName(entry, recipe), date: today() } },
    { entity: 'plan_entries', entity_id: entry.id, delete: true });
}

export function planScreen() {
  const recipes = new Map(state.data.recipes.map((r) => [r.id, r]));
  const entries = [...state.data.plan_entries].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.created_at?.localeCompare(b.created_at ?? '') || 0);
  const sections = [['ready', 'plan.ready'], ['planned', 'plan.planned'], ['idea', 'plan.ideas']]
    .map(([s, title]) => ({ title, entries: entries.filter((e) => e.state === s) }))
    .filter((s) => s.entries.length);
  const history = [...state.data.cooked].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);

  const input = h('input', {
    id: 'idea', autocomplete: 'off', enterkeyhint: 'done', placeholder: t('plan.placeholder'), 'aria-label': t('plan.add'),
    oninput: () => refresh(),
  });
  const suggestions = h('ul', { class: 'cards suggestions' });
  // The screen shows changes once the field lets go of the focus.
  const plan = (recipe) => {
    input.blur();
    planRecipe(recipe);
    input.value = '';
    refresh();
  };
  const asLink = (url) => change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { url, state: 'idea' } });
  // A recipe site's address offers all its recipes, which only a household's admin may add, or the address as a link.
  const site = h('div');
  async function offerSite(url) {
    let books;
    try {
      ({ books } = await api('GET', path(`/sources/books?url=${encodeURIComponent(url)}`)));
    } catch {
      return false;
    }
    const admin = state.household.role === 'admin';
    const add = async () => {
      site.replaceChildren();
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
    site.replaceChildren(h('div', { class: 'site-card' },
      h('p', { class: 'name' }, t('plan.site_title')),
      h('p', { class: 'hint' }, tn('plan.site_books', books.length, { site: new URL(url).hostname, books: books.join(', ') })),
      admin ? h('button', { class: 'pill primary', onclick: add }, t('plan.site_add')) : h('p', { class: 'hint' }, t('plan.site_admin')),
      h('button', { class: 'pill', onclick: () => { site.replaceChildren(); asLink(url); } }, t('plan.site_link')),
      admin && h('p', { class: 'hint' }, t('plan.site_hint'))));
    return true;
  }
  function refresh() {
    const q = normalize(input.value);
    const found = q && !/^https?:/.test(q) ? state.data.recipes.filter((r) => normalize(r.name).includes(q)).slice(0, 6) : [];
    suggestions.replaceChildren(...found.map((r) => h('li', { class: 'result' },
      h('span', { class: 'grow' }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, [r.book, cookedLine(r)].filter(Boolean).join(' · '))),
      h('button', { class: 'round small accent', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => plan(r) }, icon('plus', 20)))));
  }

  const screen = h('div', { class: 'screen plan' },
    nav('plan', state.household),
    h('div', { class: 'topbar' },
      h('h1', {}, t('plan.title')),
      h('a', { class: 'pill', href: '#/recipes' }, icon('book', 20), t('recipes.title'))),
    sections.map((s) => h('section', {},
      h('h2', {}, t(s.title)),
      h('ul', { class: 'cards' }, s.entries.map((e) => row(e, recipes.get(e.recipe_id)))))),
    sections.length === 0 && h('div', { class: 'empty' }, h('p', {}, t('plan.empty')), h('p', { class: 'hint' }, t('plan.empty_hint'))),
    h('form', {
      class: 'idea',
      onsubmit: async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        input.blur();
        refresh();
        if (!/^https?:\/\//i.test(text)) {
          change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { text, state: 'idea' } });
          return;
        }
        // A link becomes a recipe when its page has one, and stays a link when it hasn't or the phone is offline.
        site.replaceChildren();
        try {
          const { id } = await api('POST', path('/recipes'), { url: text });
          await sync();
          plan(state.data.recipes.find((r) => r.id === id));
        } catch (err) {
          if (err.message === 'error.no_recipe' && await offerSite(text)) return;
          if (err.message !== 'error.no_recipe' && state.online) fail(err);
          asLink(text);
        }
      },
    }, input, h('button', { class: 'round small accent', 'aria-label': t('plan.add') }, icon('plus', 22))),
    site,
    suggestions,
    history.length > 0 && h('section', {},
      h('h2', {}, t('plan.history')),
      h('ul', { class: 'card rows history-list' }, history.map((c) => h('li', { class: 'row-field' },
        h('span', { class: 'grow' }, c.name),
        h('span', { class: 'meta' }, day(c.date)),
        h('button', { class: 'icon', 'aria-label': t('plan.plan_again', { name: c.name }), onclick: () => planAgain(c) }, icon('plus', 18)),
        h('button', {
          class: 'icon', 'aria-label': t('plan.remove_cooked', { name: c.name }),
          onclick: async () => await sure({ title: t('plan.remove_cooked', { name: c.name }) }) && change({ entity: 'cooked', entity_id: c.id, delete: true }),
        }, icon('trash', 18)))))));
  return screen;
}

// when is a planned entry's day, or an empty one to choose it: tapping it opens the phone's date picker.
function when(entry, name) {
  const date = entry.date && new Date(`${entry.date}T12:00:00`);
  return h('label', { class: date ? 'when set' : 'when' },
    date ? [h('span', { class: 'dow' }, date.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '')), h('span', { class: 'dom' }, date.getDate())]
      : icon('calendar', 20),
    h('input', {
      type: 'date', value: entry.date ?? '', 'aria-label': t('plan.date_for', { name }),
      onclick: (e) => e.target.showPicker?.(),
      // The screen waits for a focused field to let go before it shows a change.
      onchange: (e) => {
        e.target.blur();
        change({ entity: 'plan_entries', entity_id: entry.id, fields: { date: e.target.value || null } });
      },
    }));
}

function row(entry, recipe) {
  const meta = [];
  if (recipe && entry.portions) meta.push(recipe.yield?.replace(/\d+([.,]\d+)?/, String(entry.portions)) ?? String(entry.portions));
  if (recipe?.minutes) meta.push(t('plan.minutes', { n: recipe.minutes }));
  if (entry.state === 'idea' && recipe) meta.push(...[recipe.book, cookedLine(recipe)].filter(Boolean));
  if (!recipe && entry.url) meta.push(t('plan.link'));
  if (!recipe && !entry.url) meta.push(t('plan.note'));
  const progress = entry.state === 'planned' && bought(state.data, entry);
  if (progress && !progress.of) meta.push(t('plan.nothing_on_list'));
  return h('li', { class: 'entry' },
    entry.state !== 'idea' && when(entry, entryName(entry, recipe)),
    photo(recipe, { class: 'thumb' }),
    h('a', { class: 'grow', href: `#/entry/${entry.id}` },
      h('span', { class: 'name' }, entryName(entry, recipe)),
      h('span', { class: 'sub' }, meta.join(' · ')),
      progress?.of > 0 && h('span', { class: 'progress' },
        h('progress', { max: progress.of, value: progress.bought }),
        tn('plan.bought', progress.of, { bought: progress.bought }))),
    // The one next step: an idea goes on the list, a ready entry is cooked. A planned one waits for the shopping.
    h('span', { class: 'actions' },
      entry.state === 'idea' && recipe?.ingredients.length > 0 && h('a', {
        class: 'pill', href: `#/ingredients/${entry.id}`, 'aria-label': t('plan.plan_name', { name: entryName(entry, recipe) }),
      }, t('recipes.plan')),
      entry.state === 'ready' && h('button', {
        class: 'pill primary', 'aria-label': t('plan.cook_name', { name: entryName(entry, recipe) }),
        onclick: () => cook(entry),
      }, t('plan.cooked'))));
}
