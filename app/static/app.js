// The app: finds the user's household, loads its list and shows the screen the address names.

import { addScreen } from './add.js';
import { itemScreen } from './item.js';
import { listScreen } from './list.js';
import { settingsScreen } from './settings.js';
import { api, h, languages, loadStrings, t } from './ui.js';
import { chooseHousehold, load, onRender, render, state } from './state.js';

const root = document.getElementById('app');
const screens = { '': listScreen, add: addScreen, item: itemScreen, settings: settingsScreen };

state.me = await api('GET', '/api/me');
await loadStrings(state.me.language || navigator.languages.map((l) => l.slice(0, 2)).find((l) => l in languages) || 'de');
chooseHousehold(state.me.households.find((x) => String(x.id) === localStorage.getItem('household')) ?? state.me.households[0]);

let shownHash;
onRender(async () => {
  if (!state.household) {
    root.replaceChildren(h('div', { class: 'screen' }, h('h1', {}, t('app.title')), h('p', { class: 'hint' }, t('household.none')),
      h('form', { method: 'post', action: '/logout' }, h('button', { class: 'pill' }, t('nav.logout')))));
    return;
  }
  const [, name = '', arg] = location.hash.split('/');
  // A screen that needs no request renders at once, so a tap that opens it can focus its field: an iPhone shows the
  // keyboard only for a focus within the tap.
  let screen = (screens[name] ?? listScreen)(arg);
  if (screen instanceof Promise) screen = await screen;
  root.replaceChildren(screen);
  root.querySelector('[autofocus]')?.focus();
  // A row of store buttons wider than the screen shows the chosen one.
  for (const row of root.querySelectorAll('.chips:not(.wrap)')) {
    const chosen = row.querySelector('[aria-pressed="true"]');
    if (chosen) row.scrollLeft += chosen.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - chosen.offsetWidth) / 2;
  }
  // A new screen starts at the top; the same one shown again after a change keeps its place.
  if (shownHash !== location.hash) {
    shownHash = location.hash;
    window.scrollTo(0, 0);
  }
});

if (state.household) await load();
render();
addEventListener('hashchange', () => location.hash !== shownHash && render());
// Someone else may have changed the list meanwhile: reload when the app comes back to the screen.
document.addEventListener('visibilitychange', async () => {
  // Not while adding: it would take away what is being typed.
  if (document.visibilityState === 'visible' && state.household && !document.querySelector('dialog[open]') && !location.hash.startsWith('#/add')) {
    await load();
    render();
  }
});
