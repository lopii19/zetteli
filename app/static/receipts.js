// Receipts: the PDF from the Migros, Coop or Kaufland app, read on the server, and confirmed here line by line. The
// prices go into the store's prices, and each confirmed line is remembered for the next receipt.

import { day, formatAmount, h, icon, money, nav, t, tn, toast } from './ui.js';
import { change, path, render, state, sync } from './state.js';
import { productPicker } from './picker.js';
import { dayTile } from './plan.js';

export function receiptsScreen() {
  const receipts = [...state.data.receipts].sort((a, b) => b.at.localeCompare(a.at));
  const stores = new Map(state.data.stores.map((s) => [s.id, s.name]));
  const row = (r) => {
    const open = r.lines.filter((l) => !l.product_id && !l.ignored).length;
    const priced = r.lines.filter((l) => l.product_id && !l.ignored).length;
    return h('li', {}, h('a', { class: 'receipt-row', href: `#/receipt/${r.id}` },
      h('span', { class: r.state === 'review' ? 'when set' : 'when set done' }, dayTile(r.at)),
      h('span', { class: 'grow' },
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
      if (!ids.length) return;
      await sync();
      location.hash = `#/receipt/${ids[0]}`;
    },
  });
  return h('div', { class: 'screen receipts' },
    nav('receipts', state.household),
    h('h1', {}, t('receipts.title')),
    h('label', { class: 'import-card', for: 'receipt-file' },
      h('span', { class: 'round small accent' }, icon('plus', 20)),
      h('span', { class: 'grow' }, h('span', { class: 'name' }, t('receipts.import')), h('span', { class: 'sub' }, t('receipts.import_hint')))),
    input,
    [['review', 'receipts.to_review'], ['done', 'receipts.done']].map(([s, title]) => {
      const list = receipts.filter((r) => r.state === s);
      return list.length > 0 && h('section', {}, h('h2', {}, t(title)), h('ul', { class: 'receipt-rows' }, list.map(row)));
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
  const setLine = (i, fields) => change({ entity: 'receipts', entity_id: r.id, fields: { lines: r.lines.map((l, j) => (j === i ? { ...l, ...fields } : l)) } });
  const tripItems = state.data.trips
    .filter((tr) => tr.store_id === r.store_id && tr.at.slice(0, 10) === r.at.slice(0, 10))
    .flatMap((tr) => tr.items).length;
  const open = r.lines.filter((l) => !l.product_id && !l.ignored).length;

  const line = (l, i) => {
    const product = l.product_id && products.get(l.product_id);
    const kind = l.ignored ? 'ignored' : !product ? 'open' : l.by === 'memory' ? 'memory' : l.by === 'member' ? 'confirmed' : 'suggestion';
    const amount = l.weighed ? formatAmount(l.quantity, 'kg') : l.quantity !== 1 ? `${formatAmount(l.quantity, '')} ×` : '';
    const name = product?.name ?? t(l.ignored ? 'receipts.ignored_line' : 'receipts.none');
    return h('li', { class: `receipt-line ${kind}`, 'data-id': i },
      h('div', { class: 'line-head' },
        h('span', { class: 'dot', 'aria-hidden': 'true' }),
        h('span', { class: 'grow' },
          h('span', { class: 'raw' }, l.text, amount && ` ${amount}`),
          h('span', { class: 'product-name' }, name),
          h('span', { class: `badge ${kind}` }, t(`receipts.badge_${kind}`))),
        h('span', { class: 'end' },
          h('span', { class: 'total' }, money(l.total, r.currency)),
          !done && h('span', { class: 'line-actions' },
            h('button', { class: 'pill', 'aria-expanded': String(kept.picking === i), onclick: () => { kept.picking = kept.picking === i ? null : i; delete kept.search; render(); } },
              t(product ? 'receipts.change' : 'receipts.choose')),
            kind === 'suggestion' && h('button', {
              class: 'round confirm', 'aria-label': `${t('receipts.right')}: ${name}`, onclick: () => setLine(i, { by: 'member' }),
            }, icon('check', 16))))),
      !done && kept.picking === i && productPicker({
        kept,
        name: l.text.replace(/\b\d+([.,]\d+)?\s*(g|kg|ml|l|cl|st|stk)\b/gi, '').trim(),
        noneLabel: t('receipts.ignore'),
        onChoose: (p) => {
          kept.picking = null;
          setLine(i, p ? { product_id: p.id, by: 'member', ignored: false } : { product_id: null, by: 'member', ignored: true });
        },
      }));
  };

  // apply records the prices of the matched lines for the store, remembers each line's match, and closes the receipt.
  const apply = () => {
    const changes = [];
    let saved = 0;
    for (const l of r.lines) {
      const product = l.product_id && products.get(l.product_id);
      if (product && !l.ignored && l.quantity > 0) {
        const per = l.weighed ? { price: l.total, package_amount: l.quantity, package_unit: 'kg' }
          : { price: Math.round((l.total / l.quantity) * 100) / 100, package_amount: product.package_amount ?? 1, package_unit: product.package_unit || 'pc' };
        changes.push({ entity: 'prices', entity_id: crypto.randomUUID(), fields: { product_id: product.id, store_id: store.id, source: 'receipt', at: r.at, ...per } });
        saved++;
      }
      if ((product || l.ignored) && l.by !== 'memory') {
        changes.push({ entity: 'receipt_matches', entity_id: crypto.randomUUID(), fields: { text: l.text.toLowerCase(), product_id: l.ignored ? null : product.id } });
      }
    }
    changes.push({ entity: 'receipts', entity_id: r.id, fields: { state: 'done' } });
    change(...changes);
    toast(tn('receipts.saved', saved, { store: store.name }));
    location.hash = '#/receipts';
  };

  return h('div', { class: 'screen receipt' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/receipts' }, icon('back', 22), t('receipts.title'))),
    h('header', {},
      h('h1', {}, store?.name ?? r.chain),
      h('p', { class: 'hint' }, [day(r.at), money(r.total, r.currency)].join(' · ')),
      h('p', { class: 'hint' }, tripItems ? tn('receipts.trip', tripItems) : t('receipts.no_trip'))),
    !done && h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('receipts.store') }, state.data.stores.map((s) => h('button', {
      class: 'chip', 'aria-pressed': String(s.id === r.store_id),
      onclick: () => change({ entity: 'receipts', entity_id: r.id, fields: { store_id: s.id } }),
    }, s.name))),
    h('ul', { class: 'card receipt-lines' }, r.lines.map(line)),
    h('p', { class: 'hint' }, t('receipts.legend')),
    !done && h('div', { class: 'bottombar wide' },
      h('button', { class: 'button primary grow', disabled: !store, onclick: apply },
        !store ? t('receipts.need_store') : open ? tn('receipts.apply_open', open) : t('receipts.apply'))));
}
