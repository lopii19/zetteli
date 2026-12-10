// The app: finds the user and their household, from the server or from what the phone kept, and shows the screen the
// address names.

import { entryScreen, ingredientsScreen, recipeScreen } from './entry.js';
import * as db from './db.js';
import { listScreen, status, tripsScreen } from './list.js';
import { historyScreen, planScreen } from './plan.js';
import { recipesScreen, staplesScreen } from './recipes.js';
import { receiptScreen, receiptsScreen } from './receipts.js';
import { householdsScreen, settingsScreen } from './settings.js';
import { api, APIError, h, languages, loadStrings, morph, sheetsChanged, t } from './ui.js';
import { chooseHousehold, listed, onRender, refreshMe, render, state } from './state.js';

const root = document.getElementById('app');
const screens = { '': listScreen, settings: settingsScreen, households: householdsScreen, plan: planScreen, history: historyScreen, recipes: recipesScreen, recipe: recipeScreen, staples: staplesScreen, entry: entryScreen, ingredients: ingredientsScreen,
  receipts: receiptsScreen, receipt: receiptScreen, trips: tripsScreen };

navigator.serviceWorker?.register('/sw.js');

// A new version of the app took over, after a deploy: the app that is open starts anew with it as soon as that takes
// nothing away, neither a sheet nor what is being typed, and at the place the screen is scrolled to.
const worker = navigator.serviceWorker?.controller;
let renewed = false;
function renew() {
  // A sheet that just closed still has its entry in the history: going back over it would stop the new start.
  if (!renewed || history.state?.sheet || document.querySelector('dialog[open], #app [role="dialog"]') || document.activeElement?.matches('input, textarea, select')) return;
  sessionStorage.setItem('scroll', scrollY);
  location.reload();
}
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  // The first worker of a phone takes over the app it was installed by: that one is current.
  renewed = Boolean(worker);
  renew();
});
document.addEventListener('visibilitychange', renew);
addEventListener('popstate', renew);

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

// The app starts with who the phone knows its user to be and asks the server while it shows what it kept: a connection
// that does not answer keeps nobody from their list. Only a phone that kept nothing waits.
state.me = await db.load('me');
if (!state.me) {
  try {
    state.me = await api('GET', '/api/me');
    await db.save('me', state.me);
  } catch (e) {
    state.signedOut = e.message === 'error.signed_out';
    state.online = e instanceof APIError;
    if (state.signedOut) location.href = '/login';
  }
}
await loadStrings(state.me?.language || navigator.languages.map((l) => l.slice(0, 2)).find((l) => l in languages) || 'de');

// Whoever signed in again from the status line's link is back on the screen the link was on.
addEventListener('click', (e) => e.target.closest?.('a[href="/login"]') && sessionStorage.setItem('from', location.hash), true);
if (sessionStorage.getItem('from')) history.replaceState(null, '', sessionStorage.getItem('from'));
sessionStorage.removeItem('from');

// The screens opened one from another, by their place in the browser's history, which each entry carries: a back pill
// goes back to the screen it names when that is the one before, instead of opening it a second time.
const trail = [];
let place = 0;
let replaced = false;
const hashOf = (hash) => hash || '#/';
addEventListener('click', (e) => {
  const a = e.target.closest?.('a.back');
  if (!a) return;
  e.preventDefault();
  if (trail[place - 1] === hashOf(a.hash)) {
    history.back();
  } else {
    replaced = true;
    location.replace(a.href);
  }
}, true);

// How far each screen was scrolled when it was left, for whoever comes back to it; the app puts it there itself.
const scrolled = {};
history.scrollRestoration = 'manual';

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
  // Back on a screen, by the browser or by a back pill, its user finds it where they left it.
  let back = false;
  if (fresh) {
    kept = {};
    // Where the screen was opened from, for a page that leads back there.
    state.from = shownHash;
    if (shownHash != null) scrolled[shownHash] = scrollY;
    back = replaced || history.state?.n != null;
    if (history.state?.n == null) {
      if (!replaced) place += 1;
      trail.length = place;
      history.replaceState({ ...history.state, n: place }, '');
    } else {
      place = history.state.n;
    }
    replaced = false;
    trail[place] = hashOf(location.hash);
  }
  const [, name = '', ...rest] = location.hash.split('/');
  shownHash = location.hash;
  // A screen that needs no request renders at once, so a tap that opens it can focus its field: an iPhone shows the
  // keyboard only for a focus within the tap.
  let screen = (screens[name] ?? listScreen)(rest.join('/'), kept);
  if (screen instanceof Promise) screen = await screen;
  // A newer render started while this one waited: it shows what is current.
  if (mine !== renders) return;
  // Every screen says what is wrong, without a connection or a session: what is changed on it stays on the phone.
  const wrong = !screen.querySelector('.status') && status(true);
  if (wrong) screen.querySelector('.topbar')?.after(wrong);
  // The screen's own sheets are dialogs like those over it: a screen reader stays in them.
  for (const sheet of screen.querySelectorAll('[role="dialog"]')) sheet.setAttribute('aria-modal', 'true');
  // The same screen shown again after a change updates in place, so that a change from another phone takes nothing
  // away from what is being typed.
  if (!fresh && root.firstElementChild?.classList.contains('screen')) {
    // What another phone adds or takes away further up does not move what is being looked at: when the rows at the top
    // of the window moved as one, the window moves with them.
    const rows = scrollY > 0 ? [...root.querySelectorAll('[data-id]')].filter((el) => !el.closest('[role="dialog"]') && el.getBoundingClientRect().top >= 0).slice(0, 2) : [];
    const tops = rows.map((el) => el.getBoundingClientRect().top);
    morph(root.firstElementChild, screen);
    const moved = rows.map((el, i) => el.isConnected && Math.round(el.getBoundingClientRect().top - tops[i]));
    // Not past the end: a list that got shorter has pulled the window back by itself.
    if (moved.length === 2 && moved[0] && moved[0] === moved[1]) scrollBy(0, Math.min(moved[0], document.documentElement.scrollHeight - innerHeight - scrollY));
    sheetsChanged();
    renew();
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
    if (fresh) window.scrollTo(0, (back && scrolled[location.hash]) || Number(sessionStorage.getItem('scroll')));
    sessionStorage.removeItem('scroll');
    sheetsChanged();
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
// Who the user is by now: the server may know of another household, role or language than the phone kept.
const language = state.me?.language;
if (state.me) refreshMe().then(() => state.me.language !== language && location.reload(), () => {});
