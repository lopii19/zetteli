// The list in the view of a store, or of all stores: checking off, and "Done shopping".

import { composer } from './add.js';
import { itemSheet } from './item.js';
import { doneShopping, groups, isChecked, prices } from './model.js';
import { formatAmount, h, icon, locale, money, nav, t, tn, toast } from './ui.js';
import { change, RECENT_MS, render, setView, state, store } from './state.js';

export function listScreen(arg, kept) {
  const view = store();
  const gs = groups(state.data, view);
  const visible = gs.flatMap((g) => g.entries);
  const checked = visible.filter((e) => isChecked(e.item));
  const pricing = prices(state.data, state.household.currency);
  const sum = pricing.total(visible, view);
  const cart = pricing.total(checked, view);
  const amount = (s) => s.total > 0 && money(s.total, s.currency);
  const open = gs.map((g) => ({ ...g, entries: g.entries.filter((e) => !isChecked(e.item)) })).filter((g) => g.entries.length);
  const rows = (entries) => h('ul', { class: 'card rows items' }, entries.map((e) => row(e, pricing, view, kept)));
  const shown = visible.find((e) => e.item.id === kept.item);

  return h('div', { class: 'screen list' },
    nav('list', state.household),
    h('header', {},
      h('h1', {}, view?.name ?? t('list.title')),
      status(visible.length > 0 && [tn('list.open', visible.length - checked.length), amount(sum)]),
      state.data.stores.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': t('list.view') },
        [{ id: '', name: t('list.all') }, ...state.data.stores].map((s) => h('button', {
          class: 'chip',
          'aria-pressed': String(s.id === (view?.id ?? '')),
          onclick: () => { setView(s.id); render(); },
        }, s.name)))),
    visible.length === 0 && h('div', { class: 'empty' },
      h('p', {}, t(state.data.items.length ? 'list.empty_view' : 'list.empty')),
      h('p', { class: 'hint' }, t('list.empty_hint'))),
    open.map((g) => h('section', { class: 'group' }, h('h2', {}, g.category.name), rows(g.entries))),
    // What is checked off waits in the cart until the trip is done; a tap on its circle puts it back.
    checked.length > 0 && h('section', { class: 'cart' },
      h('h2', {}, [t('list.cart'), checked.length, amount(cart)].filter(Boolean).join(' · ')), rows(checked)),
    sum.refund && h('div', { class: 'totals' },
      h('p', { class: 'count' }, h('span', {}, t('list.without_vat')), h('span', {}, money(sum.refund.withoutVAT, sum.currency))),
      h('p', { class: 'vat-note' }, sum.refund.missing > 0
        ? t('list.vat_missing', { missing: money(sum.refund.missing, sum.currency), minimum: money(view.vat_minimum ?? 0, sum.currency) })
        : t('list.vat_ok'))),
    composer(kept, checked.length > 0 && h('button', {
      type: 'button', class: 'done', 'aria-label': t('list.done', { n: checked.length }), onclick: () => done(view, checked.length),
    }, t('list.done_label'), h('span', { class: 'count-badge', 'aria-hidden': 'true' }, checked.length))),
    shown && itemSheet(shown.item, shown.product, kept));
}

// since is when the phone last reached the server: the time today, else the day and the time.
function since(at) {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

// status says whether the phone is in touch with the server, what it has not sent yet, for a moment what the last
// exchange did, and what the list holds: how much is left to buy and what it all costs.
function status(holds) {
  const waiting = state.queue.length;
  let parts;
  if (state.signedOut) parts = [t('status.signed_out')];
  else if (!state.online) parts = [t('status.offline'), state.synced && t('status.last_online', { when: since(state.synced) }), waiting && tn('status.waiting', waiting)];
  else if (waiting) parts = [tn('status.sending', waiting)];
  else if (!state.live) parts = [t('status.connecting')];
  else parts = [t('status.live'), state.recent && Date.now() - state.recent.at < RECENT_MS && t(state.recent.key)];
  const text = [...parts, ...(holds || [])].filter(Boolean).join(' · ');
  const kind = state.signedOut || !state.online ? 'off' : state.live && !waiting ? 'live' : 'busy';
  return h('p', { class: `status ${kind}`, role: 'status', 'aria-label': t('status.label') },
    h('span', { class: 'dot', 'aria-hidden': 'true' }), text,
    state.signedOut && [' · ', h('a', { href: '/login' }, t('nav.login'))]);
}

function row({ item, product }, pricing, view, kept) {
  const checked = isChecked(item);
  const sub = [formatAmount(item.amount, item.unit), item.note].filter(Boolean).join(' · ');
  const li = h('li', { class: [checked && 'checked', item.id === out && 'open'].filter(Boolean).join(' '), 'data-id': item.id },
    h('button', { class: 'label', 'aria-label': [product.name, sub].filter(Boolean).join(', '), onclick: () => { kept.item = item.id; render(); } },
      h('span', { class: 'text' }, h('span', { class: 'name' }, product.name), sub && h('span', { class: 'sub' }, sub)),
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
    }, h('span', { class: 'circle' })),
    h('button', {
      class: 'remove', 'aria-label': `${t('list.remove')}: ${product.name}`,
      onfocus: (e) => swiped(e.target.closest('li'), true),
      onclick: () => change({ entity: 'items', entity_id: item.id, delete: true }),
    }, t('list.remove')));
  swipe(li);
  return li;
}

// The item whose Remove button is out: one at a time, as on iOS.
let out = null;

// swiped slides a row to show its Remove button, or back.
function swiped(li, show) {
  out = show ? li.dataset.id : null;
  for (const row of document.querySelectorAll('.items li')) row.classList.toggle('open', row.dataset.id === out);
  li.style.transform = '';
}

// swipe lets a row be pushed to the left to bring out its Remove button. A tap on the row while it is out puts it
// back instead of opening the item. Vertical moves scroll the list, which the row's touch-action leaves to the browser.
function swipe(li) {
  const width = 96;
  let start = null;
  let dx = 0;
  let sliding = false;
  li.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.remove')) return;
    start = { x: e.clientX, y: e.clientY, base: li.classList.contains('open') ? -width : 0 };
    sliding = false;
  });
  li.addEventListener('pointermove', (e) => {
    if (!start) return;
    dx = e.clientX - start.x;
    if (!sliding && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
      sliding = true;
      li.setPointerCapture(e.pointerId);
      li.classList.add('sliding');
    }
    if (sliding) li.style.transform = `translateX(${Math.min(0, Math.max(-width - 24, start.base + dx))}px)`;
  });
  const end = () => {
    if (sliding) {
      li.classList.remove('sliding');
      swiped(li, start.base + dx < -width / 2);
    }
    start = null;
  };
  li.addEventListener('pointerup', end);
  li.addEventListener('pointercancel', end);
  // The click that ends a swipe, or taps a row that is out, does nothing else.
  li.addEventListener('click', (e) => {
    if (e.target.closest('.remove')) return;
    if (!sliding && !li.classList.contains('open')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!sliding) swiped(li, false);
    sliding = false;
  }, true);
}

// price is what an item costs in the view, after where it is cheaper, or the store the price is from when it is not
// the view's.
function price(s) {
  if (!s) return null;
  return h('span', { class: 'price' },
    s.hint
      ? h('span', { class: 'hint', title: t('list.cheaper') }, icon('arrowdown', 12), `${s.hint.store.name} ${money(s.hint.cost, s.currency)}`)
      : s.from && h('span', { class: 'unit' }, s.from.name),
    h('span', { class: 'amount' }, money(s.cost, s.currency)));
}

function done(view, n) {
  change(...doneShopping(state.data, view, state.household.currency));
  toast(tn('list.bought', n));
}
