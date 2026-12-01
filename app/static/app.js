// The app: finds the user and their household, from the server or from what the phone kept, and shows the screen the
// address names.

import { addScreen } from './add.js';
import { entryScreen, ingredientsScreen } from './entry.js';
import * as db from './db.js';
import { itemScreen, productScreen } from './item.js';
import { listScreen } from './list.js';
import { historyScreen, planScreen } from './plan.js';
import { recipeScreen, recipesScreen, staplesScreen } from './recipes.js';
import { receiptScreen, receiptsScreen } from './receipts.js';
import { householdsScreen, settingsScreen } from './settings.js';
import { api, APIError, h, languages, loadStrings, t } from './ui.js';
import { chooseHousehold, onRender, render, state } from './state.js';

const root = document.getElementById('app');
const screens = { '': listScreen, add: addScreen, item: itemScreen, product: productScreen, settings: settingsScreen, households: householdsScreen, plan: planScreen, history: historyScreen, recipes: recipesScreen, recipe: recipeScreen, staples: staplesScreen, entry: entryScreen, ingredients: ingredientsScreen,
  receipts: receiptsScreen, receipt: receiptScreen };

navigator.serviceWorker?.register('/sw.js');

try {
  state.me = await api('GET', '/api/me');
  await db.save('me', state.me);
} catch (e) {
  // Without a connection, or with a session that ended, the app goes on with what the phone kept.
  state.me = await db.load('me');
  state.signedOut = e.message === 'error.signed_out';
  state.online = e instanceof APIError;
  if (!state.me && state.signedOut) location.href = '/login';
}
await loadStrings(state.me?.language || navigator.languages.map((l) => l.slice(0, 2)).find((l) => l in languages) || 'de');

let shownHash;
let renders = 0;
onRender(async () => {
  const mine = ++renders;
  if (!state.me || !state.household) {
    root.replaceChildren(h('div', { class: 'screen' }, h('h1', {}, t('app.title')),
      h('p', { class: 'hint' }, t(state.me ? 'household.none' : 'error.network')),
      state.me?.admin && h('a', { class: 'pill', href: '/instance' }, t('instance.title')),
      state.me && h('form', { method: 'post', action: '/logout' }, h('button', { class: 'pill' }, t('nav.logout')))));
    return;
  }
  if (!state.server) {
    root.replaceChildren(h('div', { class: 'screen' }, h('p', { class: 'hint' }, t(state.online ? 'app.loading' : 'error.network'))));
    return;
  }
  const fresh = shownHash !== location.hash;
  const current = root.firstElementChild;
  // The same screen shown again after a change updates in place when it can, and waits while a field is being
  // typed in, so that a change from another phone takes nothing away.
  if (!fresh && current?.refresh) {
    current.refresh();
    return;
  }
  if (!fresh && root.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]), textarea')) return;
  const [, name = '', arg] = location.hash.split('/');
  shownHash = location.hash;
  // A screen that needs no request renders at once, so a tap that opens it can focus its field: an iPhone shows the
  // keyboard only for a focus within the tap.
  let screen = (screens[name] ?? listScreen)(arg, { fresh });
  if (screen instanceof Promise) screen = await screen;
  // A newer render started while this one waited: it shows what is current.
  if (mine !== renders) return;
  root.replaceChildren(screen);
  root.querySelector('[autofocus]')?.focus();
  // A row of store buttons wider than the screen shows the chosen one.
  for (const row of root.querySelectorAll('.chips:not(.wrap)')) {
    const chosen = row.querySelector('[aria-pressed="true"]');
    if (!chosen) continue;
    const [c, r] = [chosen.getBoundingClientRect(), row.getBoundingClientRect()];
    if (c.right > r.right) row.scrollLeft += c.right - r.right + 20;
    if (c.left < r.left) row.scrollLeft -= r.left - c.left + 20;
  }
  // A new screen starts at the top; the same one shown again after a change keeps its place.
  if (fresh) window.scrollTo(0, 0);
});

const chosen = localStorage.getItem('household');
await chooseHousehold(state.me?.households.find((x) => String(x.id) === chosen) ?? state.me?.households[0]);
render();
addEventListener('hashchange', () => location.hash !== shownHash && render());
