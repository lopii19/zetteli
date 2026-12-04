// Receipts: the PDF from the Migros, Coop or Kaufland app, read on the server, and confirmed here line by line. The
// prices go into the store's prices, and each confirmed line is remembered for the next receipt.

import { day, formatAmount, h, icon, money, parseNumber, t, tn, toast } from './ui.js';
import { change, path, render, state, sync, undoable } from './state.js';
import { productPicker } from './picker.js';
import { dayTile } from './plan.js';
import { unitSelect } from './item.js';
import { units } from './model.js';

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

// receiptChanges are the changes that close a receipt: the prices of its matched lines for its store in place of those
// it saved before, each line's match to remember, and its state. saved is how many prices that is.
export function receiptChanges(r) {
  const products = new Map(state.data.products.map((p) => [p.id, p]));
  const matches = new Map(state.data.receipt_matches.map((m) => [m.text, m.id]));
  // ponytail: a receipt's prices are those from a receipt at its time; a receipt_id on prices if two ever share it.
  const changes = state.data.prices.filter((p) => p.source === 'receipt' && Date.parse(p.at) === Date.parse(r.at))
    .map((p) => ({ entity: 'prices', entity_id: p.id, delete: true }));
  let saved = 0;
  for (const l of r.lines) {
    const product = l.product_id && products.get(l.product_id);
    if (product && !l.ignored && l.quantity > 0) {
      const unit = lineUnit(l);
      const per = unit !== 'pc' ? { price: l.total, package_amount: l.quantity, package_unit: unit }
        : { price: Math.round((l.total / l.quantity) * 100) / 100, package_amount: product.package_amount ?? 1, package_unit: product.package_unit || 'pc' };
      changes.push({ entity: 'prices', entity_id: crypto.randomUUID(), fields: { product_id: product.id, store_id: r.store_id, source: 'receipt', at: r.at, ...per } });
      saved++;
    }
    if ((product || l.ignored) && l.by !== 'memory') {
      changes.push({ entity: 'receipt_matches', entity_id: matches.get(l.text.toLowerCase()) ?? crypto.randomUUID(), fields: { text: l.text.toLowerCase(), product_id: l.ignored ? null : product.id } });
    }
  }
  changes.push({ entity: 'receipts', entity_id: r.id, fields: { state: 'done' } });
  return { changes, saved };
}

export function receiptsScreen() {
  const receipts = [...state.data.receipts].sort((a, b) => b.at.localeCompare(a.at));
  const stores = new Map(state.data.stores.map((s) => [s.id, s.name]));
  const row = (r) => {
    const open = r.lines.filter((l) => !l.product_id && !l.ignored).length;
    const priced = r.lines.filter((l) => l.product_id && !l.ignored).length;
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
      const [id] = await importReceipts(files);
      if (id) location.hash = `#/receipt/${id}`;
    },
  });
  return h('div', { class: 'screen receipts' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/settings' }, icon('back', 22), t('settings.title'))),
    h('h1', {}, t('receipts.title')),
    h('label', { class: 'row dashed', for: 'receipt-file' },
      h('span', { class: 'round small accent' }, icon('plus', 20)),
      h('span', { class: 'lines' }, h('span', { class: 'name' }, t('receipts.import')), h('span', { class: 'sub' }, t('receipts.import_hint')))),
    input,
    [['review', 'receipts.to_review'], ['done', 'receipts.done']].map(([s, title]) => {
      const list = receipts.filter((r) => r.state === s);
      return list.length > 0 && h('section', {}, h('h2', {}, t(title)), h('ul', { class: 'cards' }, list.map(row)));
    }));
}

// The screen keeps the line whose product is being chosen.
export function receiptScreen(id, kept) {
  const r = state.data.receipts.find((x) => x.id === id);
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
      // How much was bought, when the receipt reads it wrong or counts what is sold by weight: the price saved is for that.
      picking && !l.ignored && h('div', { class: 'row-field line-amount' },
        h('label', { for: `quantity-${i}` }, t('receipts.quantity')),
        h('span', { class: 'inputs' },
          h('input', {
            id: `quantity-${i}`, type: 'text', inputmode: 'decimal', class: 'amount', value: formatAmount(l.quantity, ''),
            onchange: (e) => {
              const q = parseNumber(e.target.value);
              if (q > 0) setLine(i, { quantity: q });
              else e.target.value = formatAmount(l.quantity, '');
            },
          }),
          unitSelect({ 'aria-label': t('item.package_unit'), onchange: (e) => setLine(i, { unit: e.target.value }) }, unit, units.filter(Boolean)))),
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
          undoable(t('undo.deleted', { name: store?.name ?? r.chain }), { entity: 'receipts', entity_id: r.id, delete: true });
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
      h('button', { class: 'button primary grow', disabled: !store, onclick: apply },
        !store ? t('receipts.need_store') : open.length ? tn('receipts.apply_open', open.length) : t('receipts.apply'))));
}
