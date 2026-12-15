// Receipts: the PDF from the Migros, Coop or Kaufland app, read on the server, and confirmed here line by line. The
// prices go into the store's prices, and each confirmed line is remembered for the next receipt.

import { day, formatAmount, h, icon, money, parseNumber, t, tn, toast } from './ui.js';
import { change, path, render, state, sync, undoable } from './state.js';
import { productPicker } from './picker.js';
import { dayTile } from './plan.js';
import { unitSelect } from './item.js';
import { packagedBy, packageUnits, receiptPrice } from './model.js';

// lineUnit is what a receipt line's quantity counts: the unit a member set, else kilograms for a weighed line and
// pieces for the rest.
export const lineUnit = (l) => l.unit || (l.weighed ? 'kg' : 'pc');

// importReceipts sends PDFs to the server, which reads them, and gives the ids of the receipts they became; a file that
// fails says so in a toast.
export async function importReceipts(files) {
  const ids = [];
  // The server matches by what it knows: the matches just confirmed on this phone go first.
  await sync();
  for (const file of files) {
    try {
      // The server reads no more than 5 MB.
      if (file.size > 5 << 20) throw new Error('error.too_large');
      const res = await fetch(path('/receipts'), { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/pdf' }, body: file });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'error.server');
      ids.push((await res.json()).id);
    } catch (err) {
      toast(`${file.name}: ${t(err.message.startsWith('error.') ? err.message : 'error.network')}`, 'error');
    }
  }
  if (ids.length) await sync();
  return ids;
}

// setReceiptLine says which product line i of a receipt means, or that it is ignored, or how much it is. A receipt
// already done is to review again, and saving it then replaces the prices it saved.
export function setReceiptLine(r, i, fields) {
  change({ entity: 'receipts', entity_id: r.id, fields: { lines: r.lines.map((l, j) => (j === i ? { ...l, ...fields } : l)), state: 'review' } });
}

// unsavable says why a receipt's prices cannot be saved for its store, if they cannot: no store is chosen, the store
// keeps no prices, or its prices are in another currency than the receipt.
export function unsavable(r) {
  const store = state.data.stores.find((s) => s.id === r.store_id);
  if (!store) return t('receipts.need_store');
  if (store.prices === false) return t('receipts.no_prices', { store: store.name });
  const currency = store.currency ?? state.household.currency;
  return currency === r.currency ? null : t('receipts.other_currency', { store: store.name, currency, receipt: r.currency });
}

// receiptChanges are the changes that close a receipt: the prices of its matched lines for its store in place of those
// it saved before, each line's match to remember, and its state. saved is how many prices that is.
export function receiptChanges(r) {
  const products = new Map(state.data.products.map((p) => [p.id, p]));
  const matches = new Map(state.data.receipt_matches.map((m) => [m.text, m.id]));
  const changes = [];
  // Lines of one product in one unit are one price, what they cost together for what they hold together.
  // ponytail: two packages a member gave a weight to become one package of both weights.
  const sums = new Map();
  for (const l of r.lines) {
    const product = l.product_id && products.get(l.product_id);
    if (product && !l.ignored && l.quantity > 0) {
      const unit = lineUnit(l);
      const sum = sums.get(`${product.id} ${unit}`) ?? { product, unit, total: 0, quantity: 0, weighed: l.weighed };
      sums.set(`${product.id} ${unit}`, { ...sum, total: sum.total + l.total, quantity: sum.quantity + l.quantity });
    }
    if ((product || l.ignored) && l.by !== 'memory') {
      changes.push({ entity: 'receipt_matches', entity_id: matches.get(l.text.toLowerCase()) ?? crypto.randomUUID(), fields: { text: l.text.toLowerCase(), product_id: l.ignored ? null : product.id } });
    }
  }
  for (const { product, unit, ...sum } of sums.values()) {
    changes.push({ entity: 'prices', entity_id: crypto.randomUUID(), fields: { product_id: product.id, store_id: r.store_id, source: 'receipt', at: r.at, ...receiptPrice(sum, unit, product, state.data.units) } });
    // What is weighed and has no package of its own is sold loose: an amount of it costs its share of the kilogram.
    if (sum.weighed && unit !== 'pc' && packageUnits.includes(unit) && !product.loose && !packagedBy(product, unit)) changes.push({ entity: 'products', entity_id: product.id, fields: { loose: true } });
  }
  // A trip ended after the receipt was printed noted the prices the list showed, copies of older ones: they give way
  // to the receipt's, which would else stay hidden behind them.
  const priced = new Set([...sums.values()].map((s) => s.product.id));
  // ponytail: a receipt's prices are those from a receipt at its time; a receipt_id on prices if two ever share it.
  const replaced = (p) => (p.source === 'receipt' && Date.parse(p.at) === Date.parse(r.at))
    || (p.source === 'trip' && p.store_id === r.store_id && priced.has(p.product_id) && Date.parse(p.at) > Date.parse(r.at));
  changes.push(...state.data.prices.filter(replaced).map((p) => ({ entity: 'prices', entity_id: p.id, delete: true })));
  changes.push({ entity: 'receipts', entity_id: r.id, fields: { state: 'done' } });
  return { changes, saved: sums.size };
}

// Where the receipts were opened from, the trips or the settings, is where they lead back to.
let origin = '#/settings';

export function receiptsScreen() {
  // A household without prices has no use for receipts.
  if (state.household.prices === false) {
    location.replace('#/settings');
    return h('div');
  }
  if (state.from === '#/trips' || state.from === '#/settings') origin = state.from;
  const receipts = [...state.data.receipts].sort((a, b) => b.at.localeCompare(a.at));
  const stores = new Map(state.data.stores.map((s) => [s.id, s.name]));
  const row = (r) => {
    const open = r.lines.filter((l) => !l.product_id && !l.ignored).length;
    const priced = new Set(r.lines.filter((l) => l.product_id && !l.ignored).map((l) => `${l.product_id} ${lineUnit(l)}`)).size;
    return h('li', {}, h('a', { class: 'row card', href: `#/receipt/${r.id}` },
      h('span', { class: r.state === 'review' ? 'when set' : 'when set done' }, dayTile(r.at)),
      h('span', { class: 'lines' },
        h('span', { class: 'name' }, stores.get(r.store_id) ?? r.chain),
        h('span', { class: 'sub' }, [tn('receipts.lines', r.lines.length), money(r.total, r.currency), r.state === 'done' && tn('receipts.prices', priced)]
          .filter(Boolean).join(' · '))),
      r.state === 'review' && open > 0 && h('span', { class: 'open-count' }, tn('receipts.open', open)),
      r.state === 'done' && h('span', { class: 'done-mark', 'aria-label': t('receipts.done') }, icon('check', 18))));
  };
  const input = h('input', {
    type: 'file', accept: 'application/pdf,.pdf', multiple: true, class: 'hidden-file', id: 'receipt-file',
    onchange: async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      // One receipt opens to be confirmed; several stand under "To review".
      const ids = await importReceipts(files);
      if (ids.length === 1) location.hash = `#/receipt/${ids[0]}`;
    },
  });
  return h('div', { class: 'screen receipts' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: origin }, icon('back', 22), t(origin === '#/trips' ? 'trips.title' : 'settings.title'))),
    h('h1', {}, t('receipts.title')),
    h('label', { class: 'row dashed', for: 'receipt-file' },
      icon('plus', 20),
      h('span', { class: 'lines' }, h('span', { class: 'name' }, t('receipts.import')), h('span', { class: 'sub' }, t('receipts.import_hint')))),
    input,
    [['review', 'receipts.to_review'], ['done', 'receipts.done']].map(([s, title]) => {
      const list = receipts.filter((r) => r.state === s);
      return list.length > 0 && h('section', {}, h('h2', {}, t(title)), h('ul', { class: 'cards' }, list.map(row)));
    }));
}

// The screen keeps the line whose product is being chosen.
export function receiptScreen(id, kept) {
  const r = state.household.prices !== false && state.data.receipts.find((x) => x.id === id);
  if (!r) {
    location.replace('#/receipts');
    return h('div');
  }
  const products = new Map(state.data.products.map((p) => [p.id, p]));
  const store = state.data.stores.find((s) => s.id === r.store_id);
  const done = r.state === 'done';
  const setLine = (i, fields) => setReceiptLine(r, i, fields);
  const tripItems = state.data.trips
    .filter((tr) => tr.store_id === r.store_id && tr.at.slice(0, 10) === r.at.slice(0, 10))
    .flatMap((tr) => tr.items).length;
  const lines = r.lines.map((l, i) => ({ l, i, product: l.product_id && products.get(l.product_id) }));
  const open = lines.filter((x) => !x.product && !x.l.ignored);
  const known = lines.filter((x) => x.product || x.l.ignored);

  // A line shows what the receipt says and what it costs. One without a product has the search open; one with a
  // product, or ignored, is a row to tap when it is wrong.
  const line = ({ l, i, product }) => {
    const unit = lineUnit(l);
    const amount = unit !== 'pc' ? formatAmount(l.quantity, unit) : l.quantity !== 1 ? `${formatAmount(l.quantity, '')} ×` : '';
    const raw = h('span', { class: 'raw' }, l.text, amount && ` ${amount}`);
    const total = h('span', { class: 'total' }, money(l.total, r.currency));
    const picking = kept.picking === i || (!done && !product && !l.ignored);
    return h('li', { class: product || l.ignored ? 'receipt-line' : 'receipt-line open', 'data-id': i },
      product || l.ignored
        ? h('button', { class: 'line-head', 'aria-expanded': String(picking), onclick: () => { kept.picking = kept.picking === i ? null : i; render(); } },
          h('span', { class: 'lines' }, h('span', { class: l.ignored ? 'product-name ignored' : 'product-name' }, product?.name ?? t('receipts.ignored_line')), raw),
          total, icon('chevron', 16))
        : h('div', { class: 'line-head' }, h('span', { class: 'lines' }, raw), total),
      // How much was bought, when the receipt reads it wrong or counts what is sold by weight: the price saved is for
      // that. In one of the household's own units it says what a pack holds: one "6er" is a price for six pieces.
      picking && !l.ignored && h('div', { class: 'row-field line-amount' },
        h('label', { for: `quantity-${i}` }, t('receipts.quantity')),
        h('span', { class: 'inputs' },
          h('input', {
            id: `quantity-${i}`, type: 'text', inputmode: 'decimal', class: 'amount', value: formatAmount(l.quantity, ''),
            onchange: (e) => {
              const q = parseNumber(e.target.value);
              if (q > 0) return setLine(i, { quantity: q });
              e.target.value = formatAmount(l.quantity, '');
              toast(t('error.invalid'), 'error');
            },
          }),
          unitSelect({ 'aria-label': t('item.package_unit'), onchange: (e) => setLine(i, { unit: e.target.value }) }, unit, [...new Set([...packageUnits, ...state.data.units.map((u) => u.name), unit])]))),
      picking && productPicker({
        kept: (kept.lines ??= {})[i] ??= {},
        name: l.text.replace(/\b\d+([.,]\d+)?\s*(g|kg|ml|l|cl|st|stk)\b/gi, '').trim(),
        noneLabel: t('receipts.ignore'),
        onChoose: (p) => {
          kept.picking = null;
          setLine(i, p ? { product_id: p.id, by: 'member', ignored: false } : { product_id: null, by: 'member', ignored: true });
        },
      }));
  };
  const list = (title, rows) => rows.length > 0 && h('section', {}, title && h('h2', {}, title), h('ul', { class: 'card receipt-lines' }, rows.map(line)));

  const apply = () => {
    const { changes, saved } = receiptChanges(r);
    change(...changes);
    toast(tn('receipts.saved', saved, { store: store.name }));
    location.hash = '#/receipts';
  };

  return h('div', { class: 'screen receipt' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/receipts' }, icon('back', 22), t('receipts.title')),
      // The prices it saved stay.
      h('button', {
        class: 'round danger', 'aria-label': t('receipts.delete'),
        onclick: () => {
          location.hash = '#/receipts';
          undoable(t('undo.deleted', { name: t('receipts.name', { store: store?.name ?? r.chain }) }), { entity: 'receipts', entity_id: r.id, delete: true });
        },
      }, icon('trash', 20))),
    h('header', {},
      h('h1', {}, store?.name ?? r.chain),
      h('p', { class: 'hint' }, [day(r.at), money(r.total, r.currency)].join(' · ')),
      h('p', { class: 'hint' }, tripItems ? tn('receipts.trip', tripItems) : t('receipts.no_trip'))),
    !done && h('label', { class: 'chip-select' },
      h('select', { 'aria-label': t('receipts.store'), onchange: (e) => change({ entity: 'receipts', entity_id: r.id, fields: { store_id: e.target.value } }) },
        !store && h('option', { value: '', selected: true }, t('receipts.need_store')),
        state.data.stores.map((s) => h('option', { value: s.id, selected: s.id === r.store_id }, s.name))),
      icon('down', 14)),
    done ? list(null, lines) : [list(tn('receipts.open', open.length), open), list(tn('receipts.known', known.length), known)],
    !done && h('div', { class: 'bottombar wide' },
      h('button', { class: 'button primary grow', disabled: !!unsavable(r), onclick: apply },
        unsavable(r) ?? (open.length ? tn('receipts.apply_open', open.length) : t('receipts.apply')))));
}
