// The list in the view of a store, or of all stores: checking off, and "Done shopping".

import { composer } from './add.js';
import { itemSheet } from './item.js';
import { doneShopping, groups, isChecked, prices } from './model.js';
import { formatAmount, h, icon, locale, money, nav, perUnit, t, tn } from './ui.js';
import { change, held, RECENT_MS, render, setView, state, store, undoable } from './state.js';
import { thumb } from './plan.js';
import { importReceipts } from './receipts.js';

export function listScreen(arg, kept) {
  const view = store();
  const gs = groups(state.data, view);
  const visible = gs.flatMap((g) => g.entries);
  const checked = visible.filter((e) => isChecked(e.item));
  const pricing = prices(state.data, state.household.currency);
  const sum = pricing.total(visible, view);
  const shown = visible.find((e) => e.item.id === kept.item);

  return h('div', { class: 'screen list' },
    nav('list', state.household),
    h('header', {},
      h('h1', {}, t('list.title')),
      status(),
      state.data.stores.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': t('list.view') },
        [{ id: '', name: t('list.all') }, ...state.data.stores].map((s) => h('button', {
          class: 'chip',
          'aria-pressed': String(s.id === (view?.id ?? '')),
          onclick: () => { setView(s.id); render(); },
        }, s.name)))),
    visible.length === 0 && h('div', { class: 'empty' },
      h('p', {}, t(state.data.items.length ? 'list.empty_view' : 'list.empty')),
      h('p', { class: 'hint' }, t('list.empty_hint'))),
    gs.map((g) => h('section', { class: 'group' }, h('h2', {}, g.category.name),
      h('ul', { class: 'items' }, g.entries.map((e) => row(e, pricing, view, kept))))),
    visible.length > 0 && h('div', { class: 'totals' },
      h('progress', { value: checked.length, max: visible.length, 'aria-label': tn('list.bought', checked.length) }),
      h('p', { class: 'total' },
        h('span', {}, t('list.total'), h('span', { class: 'sub' }, ` · ${tn('list.open', visible.length - checked.length)}`)),
        sum.total > 0 && h('span', {}, money(sum.total, sum.currency))),
      sum.refund && [
        h('p', { class: 'count' }, h('span', {}, t('list.without_vat')), h('span', {}, money(sum.refund.withoutVAT, sum.currency))),
        h('p', { class: 'vat-note' }, sum.refund.missing > 0
          ? t('list.vat_missing', { missing: money(sum.refund.missing, sum.currency), minimum: money(view.vat_minimum ?? 0, sum.currency) })
          : t('list.vat_ok')),
      ]),
    h('div', { class: 'bottombar' }, checked.length > 0
      ? h('div', { class: 'trip' },
        h('button', { class: 'done', 'aria-label': t('list.done', { n: checked.length }), onclick: () => done(view, checked, pricing) },
          h('span', { class: 'tick' }, icon('check', 18)), `${t('list.done_label')} · ${checked.length}`),
        addButton(kept))
      : addButton(kept)),
    composer(kept),
    shown && itemSheet(shown.item, shown.product, kept),
    trip && tripSheet());
}

// The field is focused within the tap: an iPhone shows the keyboard only then.
export function addButton(kept) {
  return h('button', { class: 'fab', 'aria-label': t('add.title'), onclick: () => { kept.adding = true; render(); document.getElementById('query').focus(); } }, icon('plus', 28));
}

// since is when the phone last reached the server: the time today, else the day and the time.
function since(at) {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

// status says whether the phone is in touch with the server, what it has not sent yet, and for a moment what the last
// exchange did.
function status() {
  const waiting = state.queue.length;
  let parts;
  if (state.signedOut) parts = [t('status.signed_out')];
  else if (!state.online) parts = [t('status.offline'), state.synced && t('status.last_online', { when: since(state.synced) }), waiting && tn('status.waiting', waiting)];
  else if (waiting) parts = [tn('status.sending', waiting)];
  else if (!state.live) parts = [t('status.connecting')];
  else parts = [t('status.live'), state.recent && Date.now() - state.recent.at < RECENT_MS && t(state.recent.key)];
  const text = parts.filter(Boolean).join(' · ');
  const kind = state.signedOut || !state.online ? 'off' : state.live && !waiting ? 'live' : 'busy';
  return h('p', { class: `status ${kind}`, role: 'status', 'aria-label': t('status.label') },
    h('span', { class: 'dot', 'aria-hidden': 'true' }), text,
    state.signedOut && [' · ', h('a', { href: '/login' }, t('nav.login'))]);
}

function row({ item, product }, pricing, view, kept) {
  const checked = isChecked(item);
  const sub = [formatAmount(item.amount, item.unit), item.note].filter(Boolean).join(' · ');
  const li = h('li', { class: [checked && 'checked', isOut(item.id) && 'open'].filter(Boolean).join(' '), 'data-id': item.id },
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
      onclick: () => undoable(t('undo.removed', { name: product.name }), { entity: 'items', entity_id: item.id, delete: true }),
    }, t('list.remove')));
  swipe(li);
  return li;
}

// The row whose Remove button is out, an item's or a plan entry's: one at a time, as on iOS.
let out = null;
export const isOut = (id) => id === out;

// swiped slides a row to show its Remove button, or back.
export function swiped(li, show) {
  out = show ? li.dataset.id : null;
  for (const row of document.querySelectorAll('.items li, li.entry')) row.classList.toggle('open', row.dataset.id === out);
  li.style.transform = '';
}

// swipe lets a row be pushed away from the thumb's side, to the left unless the phone is set left-handed, to bring out
// its Remove button. A tap on the row while it is out puts it back instead of opening the item. Vertical moves scroll
// the list, which the row's touch-action leaves to the browser.
export function swipe(li) {
  const width = 96;
  // 1, or -1 when left-handed: the row then moves to the right, and what follows reckons as if mirrored.
  let side = 1;
  let start = null;
  let dx = 0;
  let sliding = false;
  li.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.remove')) return;
    side = document.documentElement.dataset.hand === 'left' ? -1 : 1;
    start = { x: e.clientX, y: e.clientY, base: li.classList.contains('open') ? -width : 0 };
    sliding = false;
  });
  li.addEventListener('pointermove', (e) => {
    if (!start) return;
    dx = (e.clientX - start.x) * side;
    if (!sliding && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
      sliding = true;
      li.setPointerCapture(e.pointerId);
      li.classList.add('sliding');
    }
    if (sliding) li.style.transform = `translateX(${side * Math.min(0, Math.max(-width - 24, start.base + dx))}px)`;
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

// The trip just ended, while its sheet shows: what it was, and its changes, which wait on the phone.
let trip = null;
// ponytail: a sheet left open this long sends the trip, and it can't be undone any more; the sheet then drops Undo.
const TRIP_MS = 10 * 60 * 1000;

// done ends the trip: the checked items leave the list, and a sheet says what the trip was until it is closed.
function done(view, taken, pricing) {
  const changes = doneShopping(state.data, view, state.household.currency);
  const summary = {
    store: view?.name,
    n: taken.length,
    sum: pricing.total(taken, view),
    open: taken.filter((e) => !pricing.shown(e.item, e.product, view)).map((e) => e.product.name),
    ready: changes.filter((c) => c.entity === 'plan_entries').map((c) => {
      const entry = state.data.plan_entries.find((e) => e.id === c.entity_id);
      return { entry, recipe: state.data.recipes.find((r) => r.id === entry.recipe_id) };
    }),
  };
  trip = { ...summary, ...held(TRIP_MS, ...changes) };
  render();
}

// tripSheet says what the trip was: how much was bought for what, the recipes it made ready, and what has no price
// yet, which a receipt brings. A receipt added here sends the trip, which the server matches it with, and opens to be
// confirmed; done without one sends the trip too; Undo, or a tap beside the sheet, puts everything back on the list.
function tripSheet() {
  const title = trip.store ? t('trip.title', { store: trip.store }) : t('trip.title_plain');
  const close = () => {
    trip.release();
    trip = null;
    render();
  };
  const undo = () => {
    trip.undo();
    trip = null;
    render();
  };
  const input = h('input', {
    type: 'file', accept: 'application/pdf,.pdf', class: 'hidden-file', id: 'trip-receipt',
    onchange: async (e) => {
      const files = [...e.target.files];
      if (!files.length) return;
      trip.release();
      trip.reading = true;
      render();
      const [id] = await importReceipts(files);
      if (id) {
        trip = null;
        location.hash = `#/receipt/${id}`;
      } else {
        trip.reading = false;
        render();
      }
    },
  });
  return [
    h('div', { class: 'backdrop', onclick: () => trip.reading || (trip.waiting() ? undo() : close()) }),
    h('div', { class: 'item-sheet trip-sheet', role: 'dialog', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('h2', {}, title), !trip.reading && trip.waiting() && h('button', { class: 'link', onclick: undo }, t('action.undo'))),
      h('div', { class: 'row card' },
        h('span', { class: 'lines' }, h('span', { class: 'name' }, tn('list.bought', trip.n))),
        trip.sum.total > 0 && h('span', { class: 'meta' }, t('cost.about', { amount: money(trip.sum.total, trip.sum.currency) }))),
      trip.ready.map(({ entry, recipe }) => h('div', { class: 'row card' },
        h('span', { class: 'thumb' }, thumb(entry, recipe, 22)),
        h('span', { class: 'lines' }, h('span', { class: 'name' }, recipe?.name ?? entry.text ?? entry.url), h('span', { class: 'sub' }, t('trip.ready'))))),
      trip.reading
        ? h('div', { class: 'row card reading', role: 'status' }, icon('receipt', 24), h('span', { class: 'name' }, t('trip.reading')))
        : [
          trip.open.length > 0 && h('label', { class: 'row dashed', for: 'trip-receipt' },
            h('span', { class: 'lines' }, h('span', { class: 'name' }, tn('trip.open', trip.open.length)), h('span', { class: 'sub' }, t('trip.open_sub', { names: trip.open.join(', ') })))),
          h('div', { class: 'buttons' },
            h('button', { class: 'button', onclick: close }, t('action.done')),
            h('label', { class: 'button primary', for: 'trip-receipt' }, icon('receipt', 20), t('trip.receipt'))),
        ],
      input),
  ];
}
