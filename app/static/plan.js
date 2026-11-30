// The plan: what the household intends to cook, ready first, and what it cooked.

import { bought, isStaple, normalize } from './model.js';
import { api, ask, day, fail, h, icon, nav, sure, t, toast, tn, today } from './ui.js';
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
      toast(t('settings.source_loading'));
      try {
        const { id } = await api('POST', path('/sources'), { url });
        await sync();
        toast(tn('settings.source_added', state.data.recipes.filter((r) => r.source_id === id).length));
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

function row(entry, recipe) {
  const meta = [];
  if (entry.state !== 'idea' && entry.date) meta.push(day(entry.date));
  if (recipe && entry.portions) meta.push(recipe.yield?.replace(/\d+([.,]\d+)?/, String(entry.portions)) ?? String(entry.portions));
  if (recipe?.minutes) meta.push(t('plan.minutes', { n: recipe.minutes }));
  if (entry.state === 'idea' && recipe) meta.push(...[recipe.book, cookedLine(recipe)].filter(Boolean));
  if (!recipe && entry.url) meta.push(t('plan.link'));
  if (!recipe && !entry.url) meta.push(t('plan.note'));
  const progress = entry.state === 'planned' && bought(state.data, entry);
  if (progress && !progress.of) meta.push(t('plan.nothing_on_list'));
  return h('li', { class: 'entry' },
    h('a', { class: 'grow', href: `#/entry/${entry.id}` },
      h('span', { class: 'name' }, entryName(entry, recipe)),
      h('span', { class: 'sub' }, meta.join(' · ')),
      progress?.of > 0 && h('span', { class: 'progress' },
        h('progress', { max: progress.of, value: progress.bought }),
        tn('plan.bought', progress.of, { bought: progress.bought }))),
    // The one next step: an idea goes on the list, a ready entry is cooked. A planned one waits for the shopping.
    h('span', { class: 'actions' },
      entry.state === 'idea' && recipe?.ingredients.length > 0 && h('a', {
        class: 'pill', href: `#/ingredients/${entry.id}`, 'aria-label': t('plan.to_list_name', { name: entryName(entry, recipe) }),
      }, t('entry.to_list')),
      entry.state === 'ready' && h('button', {
        class: 'pill primary', 'aria-label': t('plan.cook_name', { name: entryName(entry, recipe) }),
        onclick: () => cook(entry),
      }, t('plan.cooked'))));
}

// The recipes screen lists the household's recipes, its own or one book's or all, to search through and plan, with its
// staples to restock on top.
const ours = 'ours';
const shelf = { book: null, query: '' };

export function recipesScreen() {
  const input = h('input', {
    type: 'search', autocomplete: 'off', placeholder: t('recipes.search'), 'aria-label': t('recipes.search'), value: shelf.query,
    oninput: () => { shelf.query = input.value; draw(); },
  });
  const chips = h('div', { class: 'chips' });
  const list = h('ul', { class: 'cards' });
  const empty = h('div', { class: 'empty' }, h('p', {}, t('recipes.empty')), h('p', { class: 'hint' }, t('recipes.empty_hint')));
  function draw() {
    const own = state.data.recipes.some((r) => !r.url);
    const books = [...(own ? [ours] : []), ...[...new Set(state.data.recipes.map((r) => r.book).filter(Boolean))].sort()];
    if (!books.includes(shelf.book)) shelf.book = null;
    const inShelf = (r) => !shelf.book || (shelf.book === ours ? !r.url : r.book === shelf.book);
    const planned = new Set(state.data.plan_entries.map((e) => e.recipe_id));
    const q = normalize(shelf.query);
    const shown = state.data.recipes
      .filter((r) => inShelf(r) && (!q || normalize([r.name, ...(r.ingredients ?? [])].join(' ')).includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    chips.replaceChildren(...(books.length > 1 ? [null, ...books] : []).map((b) => h('button', {
      class: 'chip', 'aria-pressed': String(shelf.book === b), onclick: () => { shelf.book = b; draw(); },
    }, b === null ? t('recipes.all') : b === ours ? t('recipes.ours') : b)));
    const staples = state.data.products.filter((p) => isStaple(state.data, p)).length;
    staplesCard.hidden = staples === 0;
    staplesCount.textContent = tn('staples.count', staples);
    list.replaceChildren(...shown.map((r) => {
      const sub = [!shelf.book && books.length > 1 && (r.url ? r.book : t('recipes.ours')), !r.url && t(`own.kind_${r.kind}`),
        r.note && t('recipes.with_note'), cookedLine(r)].filter(Boolean).join(' · ');
      const text = [h('span', { class: 'name' }, r.name), sub && h('span', { class: 'sub' }, sub)];
      return h('li', { class: 'result' },
        r.url ? h('span', { class: 'grow' }, text) : h('a', { class: 'grow', href: `#/own/${r.id}` }, text),
        r.kind === 'list'
          ? h('a', { class: 'pill', href: `#/ingredients/r:${r.id}`, 'aria-label': t('recipes.to_list_name', { name: r.name }) }, t('recipes.to_list'))
          : planned.has(r.id)
            ? h('span', { class: 'planned' }, icon('check', 16), t('recipes.planned'))
            : h('button', { class: 'pill', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => planRecipe(r) }, t('recipes.plan')));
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
        onclick: async () => {
          const r = await ask({ title: t('own.new'), placeholder: t('own.name_placeholder'), ok: t('action.add') });
          if (r.action !== 'ok' || !r.value) return;
          const id = crypto.randomUUID();
          change({ entity: 'recipes', entity_id: id, fields: { name: r.value, kind: 'recipe', ingredients: [] } });
          location.hash = `#/own/${id}`;
        },
      }, icon('plus', 18), t('own.new_short'))),
    h('h1', {}, t('recipes.title')),
    staplesCard,
    h('label', { class: 'search' }, icon('search', 18), input),
    chips, list, empty);
  screen.refresh = draw;
  return screen;
}
