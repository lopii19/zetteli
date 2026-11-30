// The list in the view of a store, or of all stores: checking off, and "Done shopping".

import { doneShopping, groups, isChecked } from './model.js';
import { formatAmount, h, icon, t, tn, toast } from './ui.js';
import { change, render, setView, state, store } from './state.js';

export function listScreen() {
  const view = store();
  const gs = groups(state.data, view);
  const visible = gs.flatMap((g) => g.entries);
  const checked = visible.filter((e) => isChecked(e.item));

  return h('div', { class: 'screen list' },
    h('div', { class: 'topbar' },
      h('a', { class: 'round', href: '#/settings', 'aria-label': t('settings.title') }, icon('home'))),
    h('header', {},
      h('h1', {}, view?.name ?? t('list.title')),
      status(),
      state.data.stores.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': t('list.view') },
        [{ id: '', name: t('list.all') }, ...state.data.stores].map((s) => h('button', {
          class: 'chip',
          'aria-pressed': String(s.id === (view?.id ?? '')),
          onclick: () => { setView(s.id); render(); },
        }, s.name)))),
    visible.length === 0
      ? h('div', { class: 'empty' },
        h('p', {}, t(state.data.items.length ? 'list.empty_view' : 'list.empty')),
        h('p', { class: 'hint' }, t('list.empty_hint')))
      : gs.map((g) => h('section', { class: 'group' },
        h('h2', {}, g.category.name),
        h('ul', { class: 'items' }, g.entries.map(row)))),
    visible.length > 0 && h('p', { class: 'count' }, tn('list.count', visible.length)),
    h('div', { class: 'bottombar' },
      h('a', {
        class: 'fab', href: '#/add', 'aria-label': t('add.title'),
        onclick: (e) => {
          e.preventDefault();
          location.hash = '#/add';
          render();
        },
      }, icon('plus', 30)),
      checked.length > 0 && h('button', { class: 'done', onclick: () => done(view, checked.length) },
        icon('check', 20), t('list.done', { n: checked.length }))));
}

// status says whether the phone is in touch with the server, and what it has not sent yet.
function status() {
  const waiting = state.queue.length;
  let text = t('status.live');
  if (state.signedOut) text = t('status.signed_out');
  else if (!state.online) text = waiting ? `${t('status.offline')} · ${tn('status.waiting', waiting)}` : t('status.offline');
  else if (waiting) text = tn('status.sending', waiting);
  else if (!state.live) text = t('status.connecting');
  const kind = state.signedOut || !state.online ? 'off' : state.live && !waiting ? 'live' : 'busy';
  return h('p', { class: `status ${kind}`, role: 'status', 'aria-label': t('status.label') },
    h('span', { class: 'dot', 'aria-hidden': 'true' }), text,
    state.signedOut && [' · ', h('a', { href: '/login' }, t('nav.login'))]);
}

function row({ item, product }) {
  const checked = isChecked(item);
  const sub = [formatAmount(item.amount, item.unit), item.note].filter(Boolean).join(' · ');
  return h('li', { class: checked ? 'checked' : '' },
    h('button', {
      class: 'check',
      'aria-pressed': String(checked),
      'aria-label': t(checked ? 'list.uncheck' : 'list.check', { name: product.name }),
      onclick: () => change({
        entity: 'items',
        entity_id: item.id,
        fields: checked ? { checked_at: null, checked_store_id: null } : { checked_at: new Date().toISOString(), checked_store_id: state.view || null },
      }),
    }, h('span', { class: 'circle' })),
    h('a', { class: 'label', href: `#/item/${item.id}` },
      h('span', { class: 'name' }, product.name),
      sub && h('span', { class: 'sub' }, sub)));
}

function done(view, n) {
  change(...doneShopping(state.data, view));
  toast(tn('list.bought', n));
}
