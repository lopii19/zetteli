// The list in the view of a store, or of all stores: checking off, and "Done shopping".

import { composer } from './add.js';
import { itemSheet } from './item.js';
import { addToList, doneShopping, dropChanges, groups, inTrip, isChecked, isStaple, planFor, prices, showing } from './model.js';
import { formatAmount, h, icon, locale, money, motion, nav, perUnit, t, tn, toast } from './ui.js';
import { change, ready, RECENT_MS, render, setView, state, store, undoable } from './state.js';
import { dayTile, entryName, thumb } from './plan.js';
import { importReceipts, lineUnit, receiptChanges, setReceiptLine, unsavable } from './receipts.js';
import { productPicker } from './picker.js';

export function listScreen(arg, kept) {
  const view = store();
  const gs = groups(state.data, view);
  const visible = gs.flatMap((g) => g.entries);
  const left = visible.filter((e) => !isChecked(e.item));
  const taken = visible.filter((e) => inTrip(e.item, view));
  const pricing = prices(state.data, state.household.currency);
  const priced = state.household.prices !== false && view?.prices !== false;
  const sum = pricing.total(left, view);
  const unpriced = priced ? left.filter((e) => !pricing.shown(e.item, e.product, view)).length : 0;
  // The refund needs a minimum on the receipt, which is what is left to buy and what the trip has so far.
  const missing = view?.vat_minimum > 0 ? view.vat_minimum - pricing.total([...left, ...taken], view).total : 0;
  const running = pricing.total(taken, view);
  const shown = visible.find((e) => e.item.id === kept.item);
  // The item left the view while its sheet was open here: its product is now sold elsewhere, or another phone took it
  // off the list.
  if (kept.item && !shown) {
    const product = state.data.products.find((p) => p.id === state.data.items.find((i) => i.id === kept.item)?.product_id);
    kept.item = null;
    if (product) toast(t('item.moved', { name: product.name, stores: showing(state.data, product).map((s) => s.name).join(', ') || t('list.all') }), 'info');
    else toast(t('item.gone'), 'error');
  }
  // Another phone ended the trip, or unchecked all of it, while its sheet was open here: nothing is left to end.
  if (trip && !trip.sent && !taken.length) trip = null;
  const trips = state.data.trips ?? [];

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
        }, s.name))),
      // What is left to buy, above the list: the checked items are in the cart, and count on the trip's button.
      visible.length > 0 && h('div', { class: 'totals' },
        h('p', { class: 'total' },
          h('span', {}, priced && t('list.total'),
            h('span', { class: 'sub' }, `${priced ? ' · ' : ''}${[tn('list.open', left.length), unpriced > 0 && tn('trip.open', unpriced)].filter(Boolean).join(' · ')}`)),
          sum.total > 0 && h('span', {}, money(sum.total, sum.currency))),
        priced && sum.refund && h('p', { class: 'count' },
          h('span', {}, !(view.vat_minimum > 0) ? t('list.without_vat') : t(missing >= 0.005 ? 'list.without_vat_missing' : 'list.without_vat_above',
            { minimum: money(view.vat_minimum, sum.currency), missing: money(missing, sum.currency) })),
          h('span', {}, money(sum.refund.withoutVAT, sum.currency))))),
    visible.length === 0 && h('div', { class: 'empty' },
      h('p', {}, t(state.data.items.length ? 'list.empty_view' : 'list.empty')),
      h('p', { class: 'hint' }, t('list.empty_hint')),
      state.data.products.some((p) => isStaple(state.data, p)) && h('a', { class: 'link', href: '#/staples' }, t('staples.restock'))),
    gs.map((g) => h('section', { class: 'group' }, h('h2', {}, g.category.name),
      h('ul', { class: 'items' }, g.entries.map((e) => row(e, pricing, view, kept))))),
    trips.length > 0 && h('a', { class: 'row card', href: '#/trips' },
      h('span', { class: 'lines' }, h('span', { class: 'name' }, t('trips.title')), h('span', { class: 'sub' }, tn('trips.count', trips.length))),
      icon('chevron', 18)),
    // While the trip's sheet shows there is no bar: the bar has grown into the sheet.
    h('div', { class: 'bottombar' }, trip ? null : taken.length > 0
      ? h('div', { class: 'trip' },
        h('button', { class: 'done', 'aria-label': t('list.done', { n: taken.length }), onclick: (e) => press(e.currentTarget, () => done(view, taken)) },
          h('span', { class: 'ring', style: `--p: ${taken.length / visible.length * 100}%` }, h('span', { class: 'tick' }, icon('check', 16))),
          h('span', { class: 'lines' }, t('list.done_label'),
            h('span', { class: 'sub' }, [t('list.progress', { n: taken.length, of: visible.length }), running.total > 0 && money(running.total, running.currency)].filter(Boolean).join(' · ')))),
        addButton(kept))
      : addButton(kept)),
    composer(kept),
    shown && itemSheet(shown.item, shown.product, kept),
    trip && tripSheet(view));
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
// exchange did. The list always shows it; the other screens only what is wrong, without a connection or a session.
export function status(quiet = false) {
  if (quiet && !state.signedOut && state.online && !state.failing) return null;
  // What can still be taken back is not on its way yet.
  const waiting = state.online ? ready().length : state.queue.length;
  // A guest has nothing to sign in with: their invitation's link lets them in again.
  const guest = state.me?.guest;
  let parts;
  if (state.signedOut) parts = [t(guest ? 'status.guest_out' : 'status.signed_out')];
  else if (!state.online) parts = [t('status.offline'), state.synced && t('status.last_online', { when: since(state.synced) }), waiting && tn('status.waiting', waiting)];
  else if (state.failing) parts = [t('status.failing')];
  else if (waiting) parts = [tn('status.sending', waiting)];
  else if (!state.live) parts = [t('status.connecting')];
  else parts = [t('status.live'), state.recent && Date.now() - state.recent.at < RECENT_MS && t(state.recent.key)];
  const text = parts.filter(Boolean).join(' · ');
  const kind = state.signedOut ? 'off out' : !state.online || state.failing ? 'off' : state.live && !waiting ? 'live' : 'busy';
  return h('p', { class: `status ${kind}`, role: 'status', 'aria-label': t('status.label') },
    h('span', { class: 'dot', 'aria-hidden': 'true' }), text,
    state.signedOut && !guest && [' · ', h('a', { href: '/login' }, t('nav.login'))]);
}

function row({ item, product }, pricing, view, kept) {
  const checked = isChecked(item);
  const sub = [formatAmount(item.amount, item.unit), item.note].filter(Boolean).join(' · ');
  // The recipes the item is for: a badge beside its name, with how many when more than one; their names are in its
  // sheet, and read out with the row.
  const names = planFor(state.data, item).map(({ entry, recipe }) => entryName(entry, recipe));
  const li = h('li', { class: [checked && 'checked', isOut(item.id) && 'open'].filter(Boolean).join(' '), 'data-id': item.id },
    h('button', { class: 'label', 'aria-label': [product.name, sub, names.length > 0 && t('list.for_names', { names: names.join(', ') })].filter(Boolean).join(', '), onclick: () => { kept.item = item.id; render(); } },
      h('span', { class: 'text' },
        h('span', { class: 'name-line' }, h('span', { class: 'name' }, product.name),
          names.length > 0 && h('span', { class: 'for' }, icon('book', 13), names.length > 1 && names.length)),
        sub && h('span', { class: 'sub' }, sub)),
      price(pricing.shown(item, product, view))),
    h('button', {
      class: 'check',
      'aria-pressed': String(checked),
      'aria-label': t(checked ? 'list.uncheck' : 'list.check', { name: product.name }),
      onclick: () => change({
        entity: 'items',
        entity_id: item.id,
        fields: checked ? { checked_at: null, checked_store_id: null } : { checked_at: new Date().toISOString(), checked_store_id: view?.id ?? null },
      }),
    }, h('span', { class: 'circle' })),
    h('button', {
      class: 'remove', 'aria-label': `${t('list.remove')}: ${product.name}`,
      onfocus: (e) => swiped(e.target.closest('li'), true),
      onclick: () => undoable(t('undo.removed', { name: product.name }), ...dropChanges(state.data, item)),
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

// A touch anywhere else puts the row back, as on iOS, and so does leaving the screen: the row is not found out again
// in another view or after a visit elsewhere.
function back() {
  out = null;
  for (const row of document.querySelectorAll('.items li.open, li.entry.open')) row.classList.remove('open');
}
addEventListener('pointerdown', (e) => { if (out && !e.target.closest('li.open')) back(); }, true);
addEventListener('hashchange', back);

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
    // What Remove took away comes back closed if it is taken back.
    if (e.target.closest('.remove')) {
      out = null;
      return;
    }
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

// The trip about to end, while its sheet shows: the store chosen for it in "All"; once it is sent, what it took and
// made ready; and, once a receipt is added, what its user says about the lines and items that are unclear.
let trip = null;

// moved shows a change of the trip's sheet as a move: the bar grows into the sheet, and the sheet sinks back into the
// bar or out of the screen. The names the two share in the style sheet make the browser draw it.
const moved = (update) => {
  if (!document.startViewTransition || !motion(1)) return update();
  document.startViewTransition(update).ready.catch(() => {});
};

// rowsMoved is moved for a change that takes rows off the list: the rows in sight get names of their own for the move,
// so that those that stay slide into the gaps of those that leave. The names are given before the move and again once
// the list is drawn anew, which drops them, and taken away after it; the Remove buttons beside the rows hide meanwhile.
function rowsMoved(update) {
  if (!document.startViewTransition || !motion(1)) return update();
  const rows = (kept) => [...document.querySelectorAll('.items li')].filter((li) => {
    const box = li.getBoundingClientRect();
    return kept ? kept.has(li.dataset.id) : box.top >= top && box.bottom <= innerHeight;
  });
  const name = (list) => list.map((li) => {
    li.style.viewTransitionName = `row-${li.dataset.id}`;
    return li.dataset.id;
  });
  const top = document.querySelector('.topbar').getBoundingClientRect().bottom;
  document.documentElement.classList.add('rows-moving');
  const kept = new Set(name(rows()));
  const move = document.startViewTransition(() => {
    update();
    name(rows(kept));
  });
  move.ready.catch(() => {});
  move.finished.finally(() => {
    document.documentElement.classList.remove('rows-moving');
    for (const li of document.querySelectorAll('.items li')) li.style.viewTransitionName = '';
  });
}

// press closes the ring and lifts the tick of the button pressed, and then runs what the press is for.
function press(button, run) {
  if (button.classList.contains('pressed')) return;
  button.classList.add('pressed');
  setTimeout(run, motion(260));
}

// done shows what the trip is in a sheet; the checked items stay crossed out on the list until the sheet ends the trip.
// In "All" the store is the one everything was checked off in, if there is one, and the sheet's to change.
function done(view, taken) {
  const stores = new Set(taken.map((e) => e.item.checked_store_id));
  moved(() => {
    trip = { where: !view && stores.size === 1 ? [...stores][0] : null, missing: {}, picks: {} };
    render();
  });
}

const marks = {
  ok: () => {
    const svg = icon('check', 20);
    svg.classList.add('ok');
    return svg;
  },
  ask: () => h('span', { class: 'mark', 'aria-hidden': 'true' }, '?'),
  warn: () => h('span', { class: 'mark warn', 'aria-hidden': 'true' }, '!'),
  none: () => h('span', { class: 'mark none', 'aria-hidden': 'true' }, '–'),
};

// tripRow is a row of the sheet: a mark for how sure it is, a name over a line about it, and what it costs.
function tripRow({ kind, name, sub, tone = '', amount, was, onclick }) {
  return h('li', { class: 'receipt-line' }, h(onclick ? 'button' : 'div', { class: 'line-head', onclick },
    kind && marks[kind](),
    h('span', { class: 'lines' }, h('span', { class: kind === 'none' ? 'product-name ignored' : 'product-name' }, name), sub && h('span', { class: `raw ${tone}` }, sub)),
    amount && h('span', { class: 'total' }, amount, was && h('span', { class: 'was' }, was))));
}

// matched sets a receipt's lines against the trip: the items taken, when the trip was to the receipt's store or to
// none, with the line that names each, the other lines, and what is unclear, the lines without a product and the items
// without a line nothing was said about.
function matched(r) {
  const products = new Map(state.data.products.map((p) => [p.id, p]));
  const lines = r.lines.map((l, i) => ({ l, i, product: l.product_id && products.get(l.product_id) }));
  const mine = (!trip.store || trip.store === r.store_id ? trip.taken : [])
    .map((e) => ({ ...e, line: lines.find((x) => x.product?.id === e.product.id && !x.l.ignored) }));
  const used = new Set(mine.map((m) => m.line?.i));
  const unclear = [
    ...lines.filter((x) => !x.product && !x.l.ignored).map((x) => ({ line: x.i })),
    ...mine.filter((m) => !m.line && !trip.missing[m.product.id]).map((m) => ({ missing: m.product.id })),
  ];
  return { lines, mine, others: lines.filter((x) => !used.has(x.i)), unclear };
}

// tripSheet says what the trip is: where it was, what was bought for how much, the recipes it makes ready, and what
// has no price at that store, which a receipt brings. Until the trip is sent the sheet shows what ending it now would
// record: what another phone unchecks meanwhile stays on the list. A receipt added here sends the trip, which the
// server matches it with, and is confirmed in the sheet; Finish sends the trip too; Keep shopping, or a tap beside
// the sheet, leaves the list as it was. Once a receipt is read only the sheet's own buttons close it: a tap beside it
// would lose what was said about the receipt.
function tripSheet(view) {
  const where = view ?? state.data.stores.find((s) => s.id === trip.where) ?? null;
  const title = where ? t('trip.title', { store: where.name }) : t('trip.title_plain');
  const products = new Map(state.data.products.map((p) => [p.id, p]));
  const ending = () => {
    const changes = doneShopping(state.data, view, state.household.currency, undefined, where);
    return {
      changes,
      taken: changes.find((c) => c.entity === 'trips').fields.items
        .map((i) => ({ ...i, product: products.get(i.product_id), item: state.data.items.find((x) => x.product_id === i.product_id) })),
      ready: changes.filter((c) => c.entity === 'plan_entries').map((c) => {
        const entry = state.data.plan_entries.find((e) => e.id === c.entity_id);
        return { entry, recipe: state.data.recipes.find((r) => r.id === entry.recipe_id) };
      }),
    };
  };
  const { taken, ready } = trip.sent ? trip : ending();
  // The trip is sent once: after a receipt that could not be read, the sheet is still open with nothing left to send.
  const end = () => {
    if (trip.sent) return;
    const { changes, ...sent } = ending();
    Object.assign(trip, sent, { sent: changes, store: where?.id ?? null });
    change(...changes);
  };
  const leave = () => moved(() => {
    trip = null;
    render();
  });
  const close = () => {
    // A second tap, while the sheet sinks, finds the trip ended.
    if (!trip || trip.closing) return;
    trip.closing = true;
    if (!trip.sent) toast(`${t('trip.saved')} · ${tn('list.bought', taken.length)}`);
    rowsMoved(() => {
      end();
      trip = null;
      render();
    });
  };
  const receipt = trip.receipt && state.data.receipts.find((r) => r.id === trip.receipt);
  if (receipt) return [h('div', { class: 'backdrop' }), receiptSheet(receipt, title, leave)];

  const input = h('input', {
    type: 'file', accept: 'application/pdf,.pdf', class: 'hidden-file', id: 'trip-receipt',
    onchange: async (e) => {
      const files = [...e.target.files];
      if (!files.length) return;
      // Without a connection no receipt is read, and the trip stays open.
      if (!state.online) return toast(t('error.network'), 'error');
      end();
      trip.reading = true;
      render();
      const [id] = await importReceipts(files);
      trip.reading = false;
      // A receipt whose prices cannot be saved as it is, for one whose store is to choose, says why on its own page.
      const r = state.data.receipts.find((x) => x.id === id);
      if (r && unsavable(r)) {
        trip = null;
        location.hash = `#/receipt/${id}`;
        return;
      }
      trip.receipt = id;
      render();
    },
  });
  // Without prices a receipt has nothing to bring.
  const priced = state.household.prices !== false && where?.prices !== false;
  const open = priced ? taken.filter((i) => i.cost == null).map((i) => i.product.name) : [];
  const total = taken.reduce((sum, i) => sum + (i.cost ?? 0), 0);
  return [
    h('div', { class: 'backdrop', onclick: () => trip.reading || (trip.sent ? close() : leave()) }),
    h('div', { class: 'item-sheet trip-sheet', role: 'dialog', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('h2', {}, title), !trip.sent && h('button', { class: 'link', onclick: leave }, t('trip.keep'))),
      // In "All" the trip is to the store chosen here, with its prices, or to none.
      !view && !trip.sent && state.data.stores.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': t('trip.where') },
        [{ id: null, name: t('trips.no_store') }, ...state.data.stores].map((s) => h('button', {
          class: 'chip',
          'aria-pressed': String(s.id === (where?.id ?? null)),
          onclick: () => { trip.where = s.id; render(); },
        }, s.name))),
      h('div', { class: 'scroll' },
        h('ul', { class: 'card receipt-lines tight' }, taken.map((i) => tripRow({
          name: i.product.name, amount: i.cost != null && money(i.cost, i.currency),
        }))),
        ready.map(({ entry, recipe }) => h('div', { class: 'row card' },
          h('span', { class: 'thumb' }, thumb(entry, recipe, 22)),
          h('span', { class: 'lines' }, h('span', { class: 'name' }, recipe?.name ?? entry.text ?? entry.url), h('span', { class: 'sub' }, t('trip.ready')))))),
      total > 0 && h('p', { class: 'sum' }, h('span', {}, t('list.total')), h('span', {}, money(total, taken[0].currency))),
      trip.reading
        ? h('div', { class: 'row card reading', role: 'status' }, icon('receipt', 24), h('span', { class: 'name' }, t('trip.reading')))
        : [
          open.length > 0 && h('label', { class: 'row dashed', for: 'trip-receipt' },
            h('span', { class: 'lines' }, h('span', { class: 'name' }, tn('trip.open', open.length)), h('span', { class: 'sub' }, t('trip.open_sub', { names: open.join(', ') })))),
          // Each button has its place and its weight, whatever the trip lacks.
          h('div', { class: 'buttons' },
            priced && h('label', { class: 'button', for: 'trip-receipt' }, icon('receipt', 20), t('trip.receipt')),
            h('button', { class: 'button primary', onclick: close }, t('trip.finish'))),
        ],
      input),
  ];
}

// receiptSheet is the trip's sheet once its receipt is read: what was paid, the trip's items with the line that names
// each, and the receipt's other lines. What is unclear is asked one at a time, a line's product or what became of an
// item the receipt does not have; then the prices are saved, as on the receipt's own page, and the trip is finished.
function receiptSheet(r, title, leave) {
  const { lines, mine, others, unclear } = matched(r);
  const store = state.data.stores.find((s) => s.id === r.store_id);
  const cash = (amount) => money(amount, r.currency);
  const next = () => {
    trip.check = matched(state.data.receipts.find((x) => x.id === r.id)).unclear[0] ?? null;
    render();
  };
  const dialog = (...children) => h('div', { class: 'item-sheet trip-sheet', role: 'dialog', 'aria-label': title }, children);
  const checkHead = () => h('div', { class: 'sheet-head' },
    h('button', { class: 'link', onclick: () => { trip.check = null; render(); } }, icon('back', 18), t('trip.back')),
    unclear.length > 0 && h('span', { class: 'meta' }, t('trip.to_check', { n: unclear.length })));

  if (trip.check?.line != null) {
    const { l, i } = lines[trip.check.line];
    return dialog(checkHead(),
      h('p', { class: 'says' }, h('span', { class: 'sub' }, t('trip.says')), h('span', { class: 'what' }, h('span', {}, l.text), h('span', { class: 'meta' }, cash(l.total)))),
      productPicker({
        kept: trip.picks[i] ??= {},
        name: l.text.replace(/\b\d+([.,]\d+)?\s*(g|kg|ml|l|cl|st|stk)\b/gi, '').trim(),
        noneLabel: t('receipts.ignore'),
        onChoose: (p) => {
          setReceiptLine(r, i, p ? { product_id: p.id, by: 'member', ignored: false } : { product_id: null, by: 'member', ignored: true });
          next();
        },
      }));
  }

  if (trip.check?.missing) {
    const m = mine.find((x) => x.product.id === trip.check.missing);
    const say = (what) => () => {
      trip.missing[m.product.id] = what;
      next();
    };
    return dialog(checkHead(),
      h('p', { class: 'says' }, h('span', { class: 'sub warn' }, t('trip.missing')),
        h('span', { class: 'what' }, h('span', {}, m.product.name), m.cost != null && h('span', { class: 'meta' }, t('cost.about', { amount: money(m.cost, m.currency) })))),
      h('button', { class: 'row card', onclick: say('back') }, h('span', { class: 'lines' }, h('span', { class: 'name' }, t('trip.put_back')), h('span', { class: 'sub' }, t('trip.put_back_sub')))),
      h('button', { class: 'row card', onclick: say('bought') }, h('span', { class: 'lines' }, h('span', { class: 'name' }, t('trip.bought_anyway')), h('span', { class: 'sub' }, t('trip.bought_anyway_sub')))));
  }

  const { changes, saved } = receiptChanges(r);
  // putBack are the changes that put back on the list what was checked off but not bought, which leaves its trip.
  const putBack = () => {
    const changes = [];
    const back = mine.filter((m) => !m.line && trip.missing[m.product.id] === 'back');
    const ids = new Set(back.map((m) => m.product.id));
    for (const c of trip.sent ?? []) {
      if (c.entity === 'trips' && c.fields.items.some((i) => ids.has(i.product_id))) {
        changes.push({ entity: 'trips', entity_id: c.entity_id, fields: { items: c.fields.items.filter((i) => !ids.has(i.product_id)) } });
      }
    }
    // ponytail: a recipe this made ready stays ready; set its plan entry back to planned if that misleads.
    for (const { item, product } of back) {
      const again = addToList(state.data, product, item);
      if (item.plan?.length) again.fields.plan = item.plan;
      changes.push(again);
    }
    return changes;
  };
  // save closes the receipt; later leaves it to be checked on its own page, with what was said so far.
  const save = () => {
    change(...changes, ...putBack());
    toast(tn('receipts.saved', saved, { store: store.name }));
    leave();
  };
  const later = () => {
    const back = putBack();
    if (back.length) change(...back);
    leave();
  };
  const lineRow = ({ l, i, product }, was) => tripRow({
    kind: product ? 'ok' : l.ignored ? 'none' : 'ask',
    name: product?.name ?? (l.ignored ? t('receipts.ignored_line') : l.text),
    sub: product || l.ignored ? [l.text, l.by && t(`receipts.by.${l.by}`)].filter(Boolean).join(' · ') : t('trip.which'),
    tone: product || l.ignored ? '' : 'ask',
    amount: cash(l.total),
    was,
    onclick: () => { trip.check = { line: i }; render(); },
  });
  // changed tells whether a counted line's price for one differs from the price the trip went with. What it was is
  // said beside the line's total, so for as many as the line counts.
  const changed = ({ price, line: { l } }) => price != null && lineUnit(l) === 'pc' && l.quantity > 0 && Math.abs(price - l.total / l.quantity) >= 0.005;
  const found = mine.filter((m) => m.line);
  return dialog(
    h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { class: 'link', onclick: later }, t('trip.later'))),
    h('p', { class: 'paid' },
      h('span', {}, t('trip.paid'), h('b', {}, cash(r.total))),
      found.length > 0 && h('span', {}, t('trip.of_list'), h('b', {}, cash(found.reduce((sum, m) => sum + m.line.l.total, 0))))),
    h('div', { class: 'scroll' },
      mine.length > 0 && [
        h('h3', {}, t('trip.from_list', { found: found.length, n: mine.length })),
        h('ul', { class: 'card receipt-lines' }, mine.map((m) => (m.line
                    ? lineRow(m.line, changed(m) && t('trip.was', { amount: money(m.price * m.line.l.quantity, m.currency) }))
          : tripRow({
            kind: trip.missing[m.product.id] ? 'none' : 'warn',
            name: m.product.name,
            sub: t(trip.missing[m.product.id] ? `trip.missing_${trip.missing[m.product.id]}` : 'trip.missing'),
            tone: trip.missing[m.product.id] ? '' : 'warn',
            onclick: () => { trip.check = { missing: m.product.id }; render(); },
          })))),
      ],
      others.length > 0 && [
        h('h3', {}, t('trip.also', { n: others.length })),
        h('ul', { class: 'card receipt-lines' }, others.map((x) => lineRow(x))),
      ]),
    h('button', { class: 'button primary', onclick: unclear.length ? () => { trip.check = unclear[0]; render(); } : save },
      unclear.length ? tn('trip.check', unclear.length) : tn('trip.save', saved)));
}

// tripsScreen is what the household bought, a trip a row, newest first: where, by whom, what was checked off, and,
// where the trip went with prices, what each item cost and their sum.
export function tripsScreen() {
  const products = new Map(state.data.products.map((p) => [p.id, p.name]));
  const stores = new Map(state.data.stores.map((x) => [x.id, x.name]));
  const members = new Map(state.data.members.map((m) => [m.id, m.name]));
  const priced = state.household.prices !== false;
  // The Swedish date is the ISO one, on the phone's clock.
  const dayOf = (at) => new Date(at).toLocaleDateString('sv');
  // A trip the server ended in the morning has the price of a package, not what the item cost.
  const cost = (i) => (priced ? i.cost ?? i.price ?? null : null);
  const trips = [...(state.data.trips ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  return h('div', { class: 'screen trips' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/' }, icon('back', 22), t('list.title')),
      priced && h('a', { class: 'pill', href: '#/receipts' }, icon('receipt', 18), t('receipts.title'))),
    h('header', {}, h('h1', {}, t('trips.title')), h('p', { class: 'hint' }, t('trips.hint'))),
    trips.length === 0 && h('p', { class: 'hint' }, t('trips.empty')),
    h('ul', { class: 'cards' }, trips.map((tr) => {
      const receipt = priced && tr.store_id && state.data.receipts.find((r) => r.store_id === tr.store_id && dayOf(r.at) === dayOf(tr.at));
      const paid = tr.items.filter((i) => cost(i) != null);
      return h('li', { 'data-id': tr.id }, h('details', { class: 'more trip-row' },
        h('summary', {},
          h('span', { class: 'when set done' }, dayTile(dayOf(tr.at))),
          h('span', { class: 'lines' },
            h('span', { class: 'name' }, stores.get(tr.store_id) ?? t('trips.no_store')),
            h('span', { class: 'sub' }, [tn('list.bought', tr.items.length), members.get(tr.by),
              paid.length > 0 && money(paid.reduce((sum, i) => sum + cost(i), 0), paid[0].currency)].filter(Boolean).join(' · '))),
          icon('down', 16)),
        h('ul', {}, tr.items.map((i) => h('li', {},
          h('span', { class: 'grow' }, products.get(i.product_id) ?? t('trips.gone')),
          h('span', {}, formatAmount(i.amount, i.unit)),
          cost(i) != null && h('span', { class: 'amount' }, money(cost(i), i.currency))))),
        receipt && h('a', { class: 'link', href: `#/receipt/${receipt.id}` }, `${t('trips.receipt')} · ${money(receipt.total, receipt.currency)}`, icon('chevron', 14))));
    })));
}
