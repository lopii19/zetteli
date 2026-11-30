// The list in the view of a store, or of all stores: checking off, and "Done shopping".

import { groups } from './model.js';
import { api, fail, formatAmount, h, icon, t, tn, toast } from './ui.js';
import { change, load, path, render, setView, state, store } from './state.js';

export function listScreen() {
  const view = store();
  const gs = groups(state.data, view);
  const visible = gs.flatMap((g) => g.entries);
  const checked = visible.filter((e) => e.item.checked);

  return h('div', { class: 'screen list' },
    h('div', { class: 'topbar' },
      h('a', { class: 'round', href: '#/settings', 'aria-label': t('settings.title') }, icon('home'))),
    h('header', {},
      h('h1', {}, view?.name ?? t('list.title')),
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
      checked.length > 0 && h('button', { class: 'done', onclick: () => done(view) },
        icon('check', 20), t('list.done', { n: checked.length }))));
}

function row({ item, product }) {
  const sub = [formatAmount(item.amount, item.unit), item.note].filter(Boolean).join(' · ');
  return h('li', { class: item.checked ? 'checked' : '' },
    h('button', {
      class: 'check',
      'aria-pressed': String(item.checked),
      'aria-label': t(item.checked ? 'list.uncheck' : 'list.check', { name: product.name }),
      onclick: () => toggle(item),
    }, h('span', { class: 'circle' })),
    h('a', { class: 'label', href: `#/item/${item.id}` },
      h('span', { class: 'name' }, product.name),
      sub && h('span', { class: 'sub' }, sub)));
}

// toggle shows the item checked at once, while the request is on its way: the tap must feel instant in the store.
async function toggle(item) {
  item.checked = !item.checked;
  item.checked_store_id = item.checked ? state.view || null : null;
  render();
  try {
    await api('PUT', path(`/items/${item.id}/checked`), { checked: item.checked, store_id: item.checked_store_id });
  } catch (e) {
    fail(e);
    await load();
    render();
  }
}

async function done(view) {
  try {
    const { removed } = await change('POST', '/done', { store_id: view?.id ?? null });
    toast(tn('list.bought', removed));
  } catch (e) {
    fail(e);
  }
}
