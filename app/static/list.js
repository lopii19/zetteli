// The list in the view of a store, or of all stores: checking off, and "Done shopping".

import { doneShopping, groups, isChecked, prices } from './model.js';
import { formatAmount, h, icon, money, nav, perUnit, t, tn, toast } from './ui.js';
import { change, render, setView, state, store } from './state.js';

export function listScreen() {
  const view = store();
  const gs = groups(state.data, view);
  const visible = gs.flatMap((g) => g.entries);
  const checked = visible.filter((e) => isChecked(e.item));
  const pricing = prices(state.data, state.household.currency);
  const sum = pricing.total(visible, view);

  return h('div', { class: 'screen list' },
    nav('list', state.household),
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
        h('ul', { class: 'items' }, g.entries.map((e) => row(e, pricing, view))))),
    visible.length > 0 && h('div', { class: 'totals' },
      h('p', { class: 'count' }, h('span', {}, tn('list.count', visible.length)),
        sum.total > 0 && h('span', {}, t('list.total', { amount: money(sum.total, sum.currency) }))),
      sum.refund && h('p', { class: 'count' }, h('span', {}, t('list.without_vat')), h('span', {}, money(sum.refund.withoutVAT, sum.currency))),
      sum.refund && h('p', { class: 'vat-note' }, sum.refund.missing > 0
        ? t('list.vat_missing', { missing: money(sum.refund.missing, sum.currency), minimum: money(view.vat_minimum ?? 0, sum.currency) })
        : t('list.vat_ok'))),
    h('div', { class: 'bottombar' },
      checked.length > 0 && h('button', { class: 'done', 'aria-label': t('list.done', { n: checked.length }), onclick: () => done(view, checked.length) },
        t('list.done_label'), h('span', { class: 'count-badge', 'aria-hidden': 'true' }, checked.length)),
      h('a', {
        class: 'fab', href: '#/add', 'aria-label': t('add.title'),
        onclick: (e) => {
          e.preventDefault();
          location.hash = '#/add';
          render();
        },
      }, icon('plus', 28))));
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

function row({ item, product }, pricing, view) {
  const checked = isChecked(item);
  const sub = [formatAmount(item.amount, item.unit), item.note].filter(Boolean).join(' · ');
  return h('li', { class: checked ? 'checked' : '' },
    h('a', { class: 'label', href: `#/item/${item.id}` },
      h('span', { class: 'text' },
        h('span', { class: 'name' }, product.name),
        sub && h('span', { class: 'sub' }, sub)),
      price(pricing.shown(item, product, view))),
    h('button', {
      class: 'check',
      'aria-pressed': String(checked),
      'aria-label': t(checked ? 'list.uncheck' : 'list.check', { name: product.name }),
      onclick: () => change({
        entity: 'items',
        entity_id: item.id,
        fields: checked ? { checked_at: null, checked_store_id: null } : { checked_at: new Date().toISOString(), checked_store_id: state.view || null },
      }),
    }, h('span', { class: 'circle' })));
}

// price is what an item costs in the view, and below it where it is cheaper, or else its unit price and where it is
// from when not from the store of the view: two lines, as many as the item's name and amount take.
function price(s) {
  if (!s) return null;
  return h('span', { class: 'price' },
    h('span', { class: 'amount' }, money(s.cost, s.currency)),
    s.hint
      ? h('span', { class: 'hint', title: t('list.cheaper') }, icon('arrowdown', 12), `${s.hint.store.name} ${money(s.hint.cost, s.currency)}`)
      : h('span', { class: 'unit' }, s.from ? `${s.from.name} · ${perUnit(s.unit, s.per)}` : perUnit(s.unit, s.per)));
}

function done(view, n) {
  change(...doneShopping(state.data, view, state.household.currency));
  toast(tn('list.bought', n));
}
