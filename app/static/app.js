// The app: finds the user and their household, from the server or from what the phone kept, and shows the screen the
// address names.

import { entryScreen, ingredientsScreen, recipeScreen } from './entry.js';
import * as db from './db.js';
import { listScreen, tripsScreen } from './list.js';
import { historyScreen, planScreen } from './plan.js';
import { recipesScreen, staplesScreen } from './recipes.js';
import { receiptScreen, receiptsScreen } from './receipts.js';
import { householdsScreen, settingsScreen } from './settings.js';
import { api, APIError, h, languages, loadStrings, morph, t } from './ui.js';
import { chooseHousehold, listed, onRender, render, state } from './state.js';

const root = document.getElementById('app');
const screens = { '': listScreen, settings: settingsScreen, households: householdsScreen, plan: planScreen, history: historyScreen, recipes: recipesScreen, recipe: recipeScreen, staples: staplesScreen, entry: entryScreen, ingredients: ingredientsScreen,
  receipts: receiptsScreen, receipt: receiptScreen, trips: tripsScreen };

navigator.serviceWorker?.register('/sw.js');

// An iPhone lays its keyboard over the page and may push the page up under it: the sheets and the menu follow what is
// visible, by the height the keyboard covers and by how far the page was pushed.
const visible = window.visualViewport;
// An iPhone says how high its keyboard is only once it is up. The sheet that adds to the list rises with it all the
// same: by the height the keyboard had last time, until the phone says what is so.
// ponytail: a page zoomed with two fingers counts as a keyboard here; tell them apart if a sheet ever stands too high.
let expected = 0;
let settled;
const follow = () => {
  const height = Math.max(0, Math.round(document.documentElement.clientHeight - visible.height));
  if (height > 0) localStorage.setItem('keyboard', height);
  // Bouncing past the page's end moves offsetTop too, without a keyboard: the menu and the sheets then stay put.
  const pushed = height > 0 ? Math.round(visible.offsetTop) : 0;
  const covered = Math.max(0, height - pushed) || expected;
  document.documentElement.style.setProperty('--kb', `${covered}px`);
  document.documentElement.style.setProperty('--vv-top', `${pushed}px`);
  document.documentElement.classList.toggle('keyboard', covered > 0);
};
visible?.addEventListener('resize', follow);
visible?.addEventListener('scroll', follow);
if (visible) {
  document.addEventListener('focusin', (e) => {
    if (!e.target.closest('#composer')) return;
    expected = Number(localStorage.getItem('keyboard')) || 0;
    follow();
    clearTimeout(settled);
    // Without a keyboard after all, one of its own for instance, the sheet goes back down.
    settled = setTimeout(() => { expected = 0; follow(); }, 700);
  });
}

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
// What the screen shown keeps while it is: a search, a sheet's choices. A screen is built anew for every change.
let kept = {};
let renders = 0;
// The screen a view transition is putting in place: a render waits for it, so that it does not show its screen early.
let switching = null;
onRender(async () => {
  const mine = ++renders;
  if (switching) await switching;
  if (!state.me) {
    root.replaceChildren(h('div', { class: 'screen' }, h('h1', {}, t('app.title')), h('p', { class: 'hint' }, t('error.network'))));
    return;
  }
  // Without a household, the user creates one or brings back one they hid.
  if (!state.household) {
    root.replaceChildren(householdsScreen());
    return;
  }
  if (!state.server) {
    root.replaceChildren(h('div', { class: 'screen' }, h('p', { class: 'hint' }, t(state.online ? 'app.loading' : 'error.network'))));
    return;
  }
  const fresh = shownHash !== location.hash;
  if (fresh) {
    kept = {};
    // Where the screen was opened from, for a page that leads back there.
    state.from = shownHash;
  }
  const [, name = '', ...rest] = location.hash.split('/');
  shownHash = location.hash;
  // A screen that needs no request renders at once, so a tap that opens it can focus its field: an iPhone shows the
  // keyboard only for a focus within the tap.
  let screen = (screens[name] ?? listScreen)(rest.join('/'), kept);
  if (screen instanceof Promise) screen = await screen;
  // A newer render started while this one waited: it shows what is current.
  if (mine !== renders) return;
  // The same screen shown again after a change updates in place, so that a change from another phone takes nothing
  // away from what is being typed.
  if (!fresh && root.firstElementChild?.classList.contains('screen')) {
    morph(root.firstElementChild, screen);
    return;
  }
  const show = () => {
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
  };
  // A new screen fades in and the tab's pill slides over, unless the screen focuses a field: the transition puts it in
  // place after the tap, and an iPhone shows the keyboard only for a focus within the tap.
  if (fresh && document.startViewTransition && !screen.querySelector('[autofocus]')) {
    switching = document.startViewTransition(show).updateCallbackDone.catch(() => {}).finally(() => { switching = null; });
  } else {
    show();
  }
});

const chosen = localStorage.getItem('household');
const shown = listed(state.me?.households);
await chooseHousehold(shown.find((x) => String(x.id) === chosen) ?? shown[0]);
render();
addEventListener('hashchange', () => location.hash !== shownHash && render());
