// The plan: what the household intends to cook, ready first, and what it cooked.

import { bought, normalize } from './model.js';
import { api, day, fail, h, icon, nav, t, tn, today } from './ui.js';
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
    change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { recipe_id: recipe.id, state: 'idea', portions: recipe.portions } });
    input.value = '';
    refresh();
  };
  function refresh() {
    const q = normalize(input.value);
    const found = q && !/^https?:/.test(q) ? state.data.recipes.filter((r) => normalize(r.name).includes(q)).slice(0, 6) : [];
    suggestions.replaceChildren(...found.map((r) => h('li', { class: 'result' },
      h('span', { class: 'grow' }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, [r.book, cookedLine(r)].filter(Boolean).join(' · '))),
      h('button', { class: 'round small accent', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => plan(r) }, icon('plus', 20)))));
  }

  const screen = h('div', { class: 'screen plan' },
    nav('plan'),
    h('h1', {}, t('plan.title')),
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
        try {
          const { id } = await api('POST', path('/recipes'), { url: text });
          await sync();
          plan(state.data.recipes.find((r) => r.id === id));
        } catch (err) {
          if (err.message !== 'error.no_recipe' && state.online) fail(err);
          change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { url: text, state: 'idea' } });
        }
      },
    }, input, h('button', { class: 'round small accent', 'aria-label': t('plan.add') }, icon('plus', 22))),
    suggestions,
    history.length > 0 && h('section', {},
      h('h2', {}, t('plan.history')),
      h('ul', { class: 'card rows history-list' }, history.map((c) => h('li', { class: 'row-field' }, h('span', { class: 'grow' }, c.name), h('span', { class: 'meta' }, day(c.date)))))));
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
    entry.state === 'ready' && h('button', { class: 'pill primary', onclick: () => cook(entry) }, t('plan.cooked')));
}
