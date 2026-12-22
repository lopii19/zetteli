// The plan: the week, what the household intends to cook, ready first, its ideas, and what it cooked.

import { backChanges, bought, cookedByRecipe, normalize, readyChanges, recipeCost, recipePicks, removeChanges, yieldFor } from './model.js';
import { day, h, icon, locale, money, nav, t, toast, tn, today } from './ui.js';
import { change, colourOf, path, render, state, undoable } from './state.js';
import { isLink, newRecipe } from './recipes.js';
import { glow, sink } from './add.js';
import { addButton, isOut, status, swipe, swiped } from './list.js';

// onList is whether some of what an entry asked for is on the list still.
export const onList = (entry) => state.data.items.some((i) => (i.plan ?? []).some((l) => l.entry_id === entry.id));

// nextStep is what an entry waits for: a ready one to be cooked; one with ingredients on the list, or none to buy, to
// be marked ready; the rest for its ingredients to go on the list.
export function nextStep(entry, recipe) {
  if (entry.state === 'ready') return 'cook';
  return onList(entry) || !recipe?.ingredients.length ? 'ready' : 'list';
}

// markReady makes an entry ready by hand, taking what it put on the list off it, with a toast to take it back.
export function markReady(entry, recipe) {
  undoable(t('undo.ready', { name: entryName(entry, recipe) }), ...readyChanges(state.data, entry));
}

// stepBack moves an entry a step back, a ready one to planned and a planned one to an idea, with a toast to take it back.
export function stepBack(entry, recipe) {
  undoable(t(entry.state === 'ready' ? 'undo.planned' : 'undo.idea', { name: entryName(entry, recipe) }), ...backChanges(state.data, entry));
}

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
function cookedLine(recipe) {
  const dates = state.data.cooked.filter((c) => c.recipe_id === recipe.id).map((c) => c.date).sort();
  return dates.length ? t('plan.cooked_times', { n: dates.length, last: day(dates.at(-1)) }) : null;
}

// photo is a recipe's picture, which the server fetches from its site, or nothing when it has none or it fails.
export function photo(recipe, attrs = {}) {
  if (!recipe?.image) return null;
  return h('img', { src: path(`/recipes/${recipe.id}/image`), alt: '', loading: 'lazy', ...attrs, onerror: (e) => e.target.remove() });
}

// tone is one of six backgrounds for a recipe's picture, always the same for its name, which shows without a photo.
export const tone = (recipe) => recipe && String([...recipe.name].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 6, 0) + 1);

// isPlanned is whether the plan has a recipe: it has each once, as the recipe's page shows the one entry it is planned by.
export const isPlanned = (recipe) => state.data.plan_entries.some((e) => e.recipe_id === recipe.id);

// planRecipe puts a recipe into the plan as an idea, unless it is there, and says whether it did.
export function planRecipe(recipe) {
  if (isPlanned(recipe)) return false;
  change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { recipe_id: recipe.id, state: 'idea', portions: recipe.portions, added_by: state.me?.id } });
  return true;
}

// planAgain puts what was cooked into the plan again: its recipe, or its name as a note when the recipe is gone.
function planAgain(cooked) {
  const recipe = state.data.recipes.find((r) => r.id === cooked.recipe_id);
  if (recipe ? !planRecipe(recipe) : inPlan(cooked)) return;
  if (!recipe) change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { text: cooked.name, state: 'idea', added_by: state.me?.id } });
  toast(t('plan.planned_again', { name: cooked.name }));
}

// inPlan is whether what was cooked is in the plan: its recipe, or its name as a note when the recipe is gone.
const inPlan = (cooked) => state.data.plan_entries.some((e) => (cooked.recipe_id && state.data.recipes.some((r) => r.id === cooked.recipe_id)
  ? e.recipe_id === cooked.recipe_id : !e.recipe_id && e.text === cooked.name));

// again is the button that plans what was cooked again, or a mark that it is planned.
const again = (cooked, name, label) => (inPlan(cooked)
  ? h('span', { class: 'done-mark' }, icon('check', 16), t('recipes.planned'))
  : h('button', { class: 'pill', 'aria-label': label, onclick: () => planAgain({ ...cooked, name }) }, t('plan.plan_short')));

// cook moves an entry from the plan into the history, and what it still has on the list goes with it.
export function cook(entry) {
  const recipe = state.data.recipes.find((r) => r.id === entry.recipe_id);
  undoable(t('plan.cook_name', { name: entryName(entry, recipe) }),
    { entity: 'cooked', entity_id: crypto.randomUUID(), fields: { recipe_id: entry.recipe_id, name: entryName(entry, recipe), date: today() } },
    ...removeChanges(state.data, entry));
}

// unplan takes an entry out of the plan, with what it still has on the list, and a toast to take it back.
export function unplan(entry, name) {
  undoable(t('undo.removed', { name }), ...removeChanges(state.data, entry));
}

// The screen keeps whether the sheet that adds is open and what is typed there, the day whose sheet is open, and how
// many weeks ahead it shows.
export function planScreen(arg, kept) {
  const recipes = new Map(state.data.recipes.map((r) => [r.id, r]));
  const entries = [...state.data.plan_entries].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.created_at?.localeCompare(b.created_at ?? '') || 0);
  const week = weekOf(today(), kept.week ?? 0);
  const toWeek = (n) => {
    kept.week = n;
    render();
  };
  const sections = [
    ['plan.ready', entries.filter((e) => e.state === 'ready')],
    ['plan.planned', entries.filter((e) => e.state === 'planned')],
  ].filter(([, list]) => list.length);
  const ideas = entries.filter((e) => e.state === 'idea');
  const cooked = [...state.data.cooked].sort((a, b) => b.date.localeCompare(a.date));
  const busy = new Set(entries.filter((e) => e.state !== 'idea' && e.date).map((e) => e.date));
  const closeDay = () => {
    kept.day = null;
    render();
  };

  return h('div', { class: 'screen plan' },
    nav('plan', state.household),
    h('div', { class: 'topbar' },
      h('h1', {}, t('plan.title')),
      h('div', { class: 'pager' },
        h('button', { 'aria-label': t('plan.prev_week'), onclick: () => toWeek((kept.week ?? 0) - 1) }, icon('back', 20)),
        h('button', { class: 'now', disabled: !kept.week, onclick: () => toWeek(0) }, t('plan.today')),
        h('button', { 'aria-label': t('plan.next_week'), onclick: () => toWeek((kept.week ?? 0) + 1) }, icon('chevron', 20)))),
    status(true),
    h('ol', { class: 'week', 'aria-label': kept.week ? `${longDay(week[0])} – ${longDay(week[6])}` : t('plan.this_week') }, week.map((d) => h('li', { class: d === today() ? 'today' : d < today() ? 'past' : null, 'aria-current': d === today() ? 'date' : null },
      h('button', { 'aria-label': longDay(d), onclick: () => { kept.day = d; render(); } },
        dayTile(d), busy.has(d) && h('span', { class: 'dot', 'aria-label': t('plan.something_planned') }))))),
    sections.map(([title, list]) => h('section', {},
      h('h2', {}, t(title)),
      h('ul', { class: 'cards' }, list.map((e) => row(e, recipes.get(e.recipe_id)))))),
    ideas.length > 0 && h('section', {},
      h('h2', {}, t('plan.ideas')),
      h('ul', { class: 'cards' }, ideas.map((e) => row(e, recipes.get(e.recipe_id))))),
    entries.length === 0 && h('div', { class: 'empty' }, h('p', {}, t('plan.empty')), h('p', { class: 'hint' }, t('plan.empty_hint'))),
    cooked.length > 0 && h('a', { class: 'row card', href: '#/history' },
      h('span', { class: 'lines' },
        h('span', { class: 'name' }, t('plan.history')),
        h('span', { class: 'sub' }, tn('plan.history_sub', cooked.length, { name: cooked[0].name, day: day(cooked[0].date) }))),
      icon('chevron', 18)),
    h('div', { class: 'bottombar' }, addButton(kept)),
    kept.adding && addSheet(kept),
    // A day takes what is planned without a day, the ideas, and what is planned on another day, which moves.
    kept.day && daySheet(kept.day, entries,
      [...entries.filter((e) => e.state !== 'idea' && !e.date), ...ideas, ...entries.filter((e) => e.state !== 'idea' && e.date && e.date !== kept.day)], recipes, closeDay));
}

// addSheet is the sheet the plan's add button opens over it, as the list's does: it suggests recipes, or shows those
// whose name matches what is typed, above the field, and takes what is typed as a note, or as a link, which the new
// recipe sheet reads. It stays open until Done closes it. The suggestions are those of the moment it opened, so that
// planning one does not put another in its place.
function addSheet(kept) {
  kept.q ??= '';
  kept.added ??= new Set();
  kept.picks ??= recipePicks(state.data, state.household.currency, today(), 6).map((p) => p.recipe.id);
  const text = kept.q.trim();
  const q = normalize(text);
  const link = isLink(text);
  const planned = new Set(state.data.plan_entries.map((e) => e.recipe_id));
  // A recipe's name typed out, or tapped among the suggestions, means the recipe, not a note of its name.
  const named = !link && state.data.recipes.find((r) => normalize(r.name) === q);
  const found = q && !link ? state.data.recipes.filter((r) => normalize(r.name).includes(q)).slice(0, 6) : [];
  const picks = q ? [] : kept.picks.map((id) => state.data.recipes.find((r) => r.id === id)).filter(Boolean);
  // The field keeps its focus through a redraw, so its text is set here.
  const set = (value) => {
    kept.q = value;
    document.getElementById('query').value = value;
  };
  const shut = () => Object.assign(kept, { adding: false, closing: false, q: '', added: null, picks: null });
  const close = () => {
    if (kept.closing) return;
    kept.closing = true;
    sink(() => {
      shut();
      render();
    });
  };
  const plan = (recipe) => {
    kept.added.add(recipe.id);
    planRecipe(recipe);
    toast(t('plan.planned_again', { name: recipe.name }));
  };
  const add = () => {
    if (!text) return close();
    if (link) {
      shut();
      render();
      return newRecipe(null, text);
    }
    set('');
    if (named && !planned.has(named.id)) return plan(named);
    // What the plan has, a recipe or a note, it does not take a second time.
    if (named || state.data.plan_entries.some((e) => !e.recipe_id && normalize(e.text ?? '') === q)) {
      render();
      return toast(t('plan.planned_again', { name: named?.name ?? text }));
    }
    change({ entity: 'plan_entries', entity_id: crypto.randomUUID(), fields: { text, state: 'idea', added_by: state.me?.id } });
    return toast(t('add.added', { name: text }));
  };
  const mark = () => h('span', { class: 'done-mark', role: 'img', 'aria-label': t('recipes.planned') }, icon('check', 20));

  return [
    h('div', { class: 'backdrop', onclick: close }),
    h('div', { id: 'composer', class: 'item-sheet composer', role: 'dialog', 'aria-label': t('plan.add') },
      h('div', { class: 'sheet-head' },
        h('h2', {}, t(found.length ? 'recipes.title' : picks.length ? 'recipes.suggestions' : 'plan.add')),
        h('button', { type: 'button', class: 'pill', onclick: close }, t('action.done'))),
      h('ul', { class: 'quick' }, picks.map((r) => h('li', {},
        h('button', { class: 'name', onclick: () => { set(r.name); document.getElementById('query').focus(); render(); } }, r.name),
        h('button', {
          class: kept.added.has(r.id) ? 'added' : '',
          'aria-label': t(kept.added.has(r.id) ? 'recipes.planned' : 'plan.add_recipe', { name: r.name }), onclick: () => kept.added.has(r.id) || planned.has(r.id) || plan(r),
        }, icon(kept.added.has(r.id) ? 'check' : 'plus', 18))))),
      h('ul', { class: 'cards suggestions' }, found.map((r) => h('li', { class: 'row card result', 'data-id': r.id },
        h('span', { class: 'thumb small' }, thumb({}, r, 18)),
        h('span', { class: 'lines' }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, [r.book, cookedLine(r)].filter(Boolean).join(' · '))),
        planned.has(r.id) ? mark() : h('button', { class: 'round small accent', 'aria-label': t('plan.add_recipe', { name: r.name }), onclick: () => plan(r) }, icon('plus', 20))))),
      // What Enter does with what is typed, said and offered to tap.
      text && h('button', { class: 'row dashed', onclick: add }, icon(link ? 'link' : named ? 'fork' : 'note', 20),
        h('span', { class: 'lines' }, h('span', { class: 'name' }, t(link ? 'plan.add_link' : named ? 'plan.add_recipe' : 'plan.add_note', { name: named?.name ?? text })))),
      h('form', { id: 'add-form', onsubmit: (e) => { e.preventDefault(); add(); } },
        h('div', { class: 'field' },
          h('input', {
            id: 'query', type: 'search', enterkeyhint: 'done', autocomplete: 'off', placeholder: t('plan.placeholder'), 'aria-label': t('plan.add'), value: kept.q,
            oninput: (e) => { kept.q = e.target.value; render(); },
          }),
          // The button stays in the form while it has nothing to add: without one, Enter would not send the form.
          h('button', { class: text ? '' : 'idle', 'aria-label': t('plan.add') }, icon('plus', 24)))))];
}

// longDay is a date written out, "Donnerstag, 3. Dezember".
const longDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });

// daySheet is what a day of the week has planned, and the ideas to plan on it. Planning one shows it among what is
// planned on the day, and then the sheet goes down and its row in the plan lights up.
function daySheet(iso, entries, ideas, recipes, close) {
  const planned = entries.filter((e) => e.date === iso && e.state !== 'idea');
  const dow = dayTile(iso)[0].textContent;
  return [
    h('div', { class: 'backdrop', onclick: close }),
    h('div', { class: 'item-sheet day-sheet', role: 'dialog', 'aria-label': longDay(iso) },
      h('div', { class: 'sheet-head' }, h('h2', {}, longDay(iso)), h('button', { class: 'pill', onclick: close }, t('action.done'))),
      planned.length > 0 && h('ul', { class: 'cards' }, planned.map((e) => row(e, recipes.get(e.recipe_id)))),
      h('p', { class: 'hint' }, t(ideas.length ? 'plan.day_hint' : 'plan.day_no_ideas')),
      h('ul', { class: 'cards suggestions' }, ideas.map((e) => {
        const recipe = recipes.get(e.recipe_id);
        const name = entryName(e, recipe);
        return h('li', { class: 'row card result', 'data-id': e.id },
          h('span', { class: 'thumb small' }, thumb(e, recipe, 18)),
          h('span', { class: 'lines' }, h('span', { class: 'name' }, name), h('span', { class: 'sub' }, e.date && e.state !== 'idea' ? day(e.date) : ideaSub(e, recipe))),
          h('button', {
            class: 'pill primary', 'aria-label': t('plan.plan_on_name', { name, day: longDay(iso) }),
            onclick: () => {
              change({ entity: 'plan_entries', entity_id: e.id, fields: { date: iso, ...(e.state === 'idea' && { state: 'planned' }) } });
              sink(() => {
                close();
                const row = document.querySelector(`.screen.plan > section .entry[data-id="${e.id}"]`);
                row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                glow(row);
              }, document.querySelector('.day-sheet'));
            },
          }, t('plan.plan_on', { day: dow })));
      })))];
}

// historyScreen is what the household cooked, newest first, to plan again or take out.
export function historyScreen(arg, kept) {
  const cooked = [...state.data.cooked].sort((a, b) => b.date.localeCompare(a.date));
  const chip = (by, label) => h('button', { class: 'chip', 'aria-pressed': String(!!kept.byRecipe === by), onclick: () => { kept.byRecipe = by; render(); } }, t(label));
  return h('div', { class: 'screen history' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/plan' }, icon('back', 22), t('plan.title'))),
    h('h1', {}, t('plan.history')),
    cooked.length === 0 && h('p', { class: 'hint' }, t('plan.history_empty')),
    cooked.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': t('list.view') }, chip(false, 'plan.history_log'), chip(true, 'plan.history_by_recipe')),
    kept.byRecipe && byRecipe(),
    cooked.length > 0 && !kept.byRecipe && h('ul', { class: 'cards history-list' }, cooked.map(cookedRow)));
}

// cookedRow is a meal of the history, as a row of the plan is: to plan again, or pushed to the side to take out.
function cookedRow(c) {
  const recipe = state.data.recipes.find((r) => r.id === c.recipe_id);
  const li = h('li', { class: isOut(c.id) ? 'row card entry by-recipe open' : 'row card entry by-recipe', 'data-id': c.id },
    h('span', { class: 'thumb' }, thumb({}, recipe, 22)),
    h(recipe ? 'a' : 'span', { class: 'lines', href: recipe && `#/recipe/${recipe.id}` },
      h('span', { class: 'name' }, c.name), h('span', { class: 'sub' }, day(c.date))),
    again(c, c.name, t('plan.plan_again', { name: c.name })),
    h('button', {
      class: 'remove', 'aria-label': t('plan.remove_cooked', { name: c.name }),
      onfocus: (e) => swiped(e.target.closest('li'), true),
      onclick: () => undoable(t('undo.removed', { name: c.name }), { entity: 'cooked', entity_id: c.id, delete: true }),
    }, t('list.remove')));
  swipe(li);
  return li;
}

// byRecipe is the history a recipe a row: what was not cooked in a while, and what is cooked most often.
function byRecipe() {
  const recipes = new Map(state.data.recipes.map((r) => [r.id, r]));
  const { long, often } = cookedByRecipe(state.data.cooked, today());
  const ago = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const row = (c, last) => {
    const recipe = recipes.get(c.recipe_id);
    const name = recipe?.name ?? c.name;
    return h('li', { class: 'row card by-recipe', 'data-id': c.recipe_id ?? c.name },
      h('span', { class: 'thumb' }, thumb({}, recipe, 22)),
      h(recipe ? 'a' : 'span', { class: 'lines', href: recipe && `#/recipe/${recipe.id}` },
        h('span', { class: 'name' }, name), h('span', { class: 'sub' }, t('plan.cooked_count', { n: c.n, last }))),
      again(c, name, t('plan.add_recipe', { name })));
  };
  return [
    long.length > 0 && h('section', {}, h('h2', {}, t('plan.long_ago')),
      h('ul', { class: 'cards' }, long.map((c) => row(c, ago.format(-Math.round(c.days / 7), 'week'))))),
    often.length > 0 && h('section', {}, h('h2', {}, t('plan.most_cooked')),
      h('ul', { class: 'cards' }, often.map((c) => row(c, day(c.last))))),
  ];
}

// weekOf is the days from Monday to Sunday of the week of an ISO date, or of the week so many weeks after it.
function weekOf(iso, weeks = 0) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * weeks);
  return Array.from({ length: 7 }, () => {
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    d.setDate(d.getDate() + 1);
    return day;
  });
}

// dayTile is a date as the plan shows it on its own: the weekday small above the day of the month.
export function dayTile(iso) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  // Portuguese writes its short weekdays out, "segunda": three letters fit the tile in every language.
  return [h('span', { class: 'dow' }, d.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '').slice(0, 3)), h('span', { class: 'dom' }, d.getDate())];
}

// cost is what an entry's recipe costs for the portions planned, or null while no ingredient has a price.
function cost(entry, recipe) {
  const c = recipe && recipeCost(state.data, recipe, state.household.currency, entry.portions ?? recipe.portions);
  return c?.total > 0 ? c : null;
}
const perPortion = (c) => c?.portion != null && t('cost.portion', { amount: money(c.portion, state.household.currency) });

// thumb is an entry's picture: its recipe's photo, or what it is, a recipe, a link or a note.
export function thumb(entry, recipe, size = 26) {
  return h('span', { class: 'cover', 'data-tone': tone(recipe) }, icon(recipe ? 'fork' : entry.url ? 'link' : 'note', size), photo(recipe));
}

// addedBy is who put an idea into the plan, as their initial in their colour on the corner of its picture. A
// household of one has nobody to tell apart.
function addedBy(entry) {
  const { members } = state.data;
  const i = entry.state === 'idea' && members.length > 1 ? members.findIndex((m) => m.id === entry.added_by) : -1;
  if (i < 0) return null;
  const { name } = members[i];
  return h('span', { class: 'by', ...colourOf(entry.added_by), role: 'img', 'aria-label': t('plan.added_by', { name }) }, name.slice(0, 1).toUpperCase());
}

// ideaSub is the line under an idea: how long its recipe takes, what it costs and where it is from, or what it is.
const ideaSub = (entry, recipe) => (recipe
  ? [recipe.minutes && t('plan.minutes', { n: recipe.minutes }), perPortion(cost(entry, recipe)), recipe.book].filter(Boolean).join(' · ')
  : t(entry.url ? 'plan.link' : 'plan.note'));

// tile is a recipe, or an idea, as a tile of one size wherever it shows: its picture, its name on two lines, a line
// about it, and its next step in the picture's corner.
export function tile({ href, cover, name, sub, action, id, cls = '' }) {
  return h('li', { class: `recipe ${cls}`.trim(), 'data-id': id },
    h('a', { href }, cover, h('span', { class: 'name' }, name), h('span', { class: 'sub' }, sub)),
    action);
}

// when is a planned entry's day, or an empty one to choose it: tapping it opens the phone's date picker. A day chosen
// for an idea plans it, as the day's sheet does.
export function when(entry, name) {
  const date = !!entry.date;
  // A day that has passed stands out: the entry waits to be cooked or moved.
  return h('label', { class: date ? (entry.date < today() ? 'when set late' : 'when set') : 'when' },
    date ? dayTile(entry.date) : icon('calendar', 20),
    h('input', {
      type: 'date', value: entry.date ?? '', 'aria-label': t('plan.date_for', { name }),
      onclick: (e) => e.target.showPicker?.(),
      onchange: (e) => change({ entity: 'plan_entries', entity_id: entry.id,
        fields: { date: e.target.value || null, ...(entry.state === 'idea' && e.target.value && { state: 'planned' }) } }),
    }));
}

function row(entry, recipe) {
  const meta = [];
  // An idea says what helps to choose it, what it costs; one planned says for how many it is.
  const idea = entry.state === 'idea';
  // The tile shows a weekday and a day: in another month than this one, the row says which.
  if (entry.date && !idea && entry.date.slice(0, 7) !== today().slice(0, 7)) meta.push(day(entry.date));
  if (recipe && entry.portions && !idea) meta.push(yieldFor(recipe, entry.portions));
  if (recipe?.minutes) meta.push(t('plan.minutes', { n: recipe.minutes }));
  const portion = idea && perPortion(cost(entry, recipe));
  if (portion) meta.push(portion);
  if (!recipe && entry.url) meta.push(t('plan.link'));
  if (!recipe && !entry.url) meta.push(t('plan.note'));
  if (entry.state === 'idea' && recipe?.book) meta.push(recipe.book);
  if (entry.state === 'planned' && !bought(state.data, entry).of) meta.push(t('plan.nothing_on_list'));
  const link = recipe?.url ?? entry.url;
  const name = entryName(entry, recipe);
  const next = nextStep(entry, recipe);
  const li = h('li', { class: isOut(entry.id) ? 'row card entry open' : 'row card entry', 'data-id': entry.id },
    entry.state !== 'idea' && when(entry, entryName(entry, recipe)),
    link
      ? h('a', { class: 'thumb', href: link, target: '_blank', rel: 'noopener', 'aria-label': `${t('plan.open')}: ${entryName(entry, recipe)}` },
        thumb(entry, recipe, 22), h('span', { class: 'out' }, icon('external', 12)), addedBy(entry))
      : h('span', { class: 'thumb' }, thumb(entry, recipe, 22), addedBy(entry)),
    h('a', { class: 'lines', href: `#/entry/${entry.id}` },
      h('span', { class: 'name' }, entryName(entry, recipe)),
      h('span', { class: 'sub' }, meta.join(' · ')),
      shopping(entry)),
    // An entry's next step, but for one whose ingredients are on the list: it waits for the shopping. A link opens from
    // its thumb.
    h('span', { class: 'actions' },
      next === 'list' && h('a', {
        class: 'pill primary', href: `#/ingredients/${entry.id}`, 'aria-label': t('plan.to_list_name', { name }),
      }, t('plan.to_list')),
      next === 'ready' && !onList(entry) && h('button', {
        class: 'pill', 'aria-label': `${t('entry.ready')}: ${name}`, onclick: () => markReady(entry, recipe),
      }, t('entry.ready')),
      next === 'cook' && h('button', {
        class: 'pill primary', 'aria-label': t('plan.cook_name', { name }), onclick: () => cook(entry),
      }, t('plan.cooked'))),
    // Pushed to the side, as an item of the list is, a row shows its Remove button.
    h('button', {
      class: 'remove', 'aria-label': `${t('list.remove')}: ${name}`,
      onfocus: (e) => swiped(e.target.closest('li'), true),
      onclick: () => unplan(entry, name),
    }, t('list.remove')));
  swipe(li);
  return li;
}

// shopping is how far a planned entry's shopping is, as a bar and "3 von 5 gekauft", or nothing while none of it is on the list.
export function shopping(entry) {
  const p = entry.state === 'planned' && bought(state.data, entry);
  return p?.of > 0 ? h('span', { class: 'progress' }, h('progress', { max: p.of, value: p.bought }), tn('plan.bought', p.of, { bought: p.bought })) : null;
}
