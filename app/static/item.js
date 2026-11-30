// One item of the list: its amount and note, its product's name, category, package and stores, and the product's
// prices, where a new one is entered. Changes save at once.

import { prices, units } from './model.js';
import { ask, formatAmount, h, icon, locale, money, parseNumber, perUnit, t } from './ui.js';
import { change, render, state, store } from './state.js';

// The store a price is entered for, chosen on this screen; the store of the list's view at first.
let priceStore = null;

const per = { g: 'kg', kg: 'kg', ml: 'l', l: 'l', pc: 'pc' };

export function itemScreen(id, { fresh }) {
  const item = state.data.items.find((i) => i.id === id);
  const product = item && state.data.products.find((p) => p.id === item.product_id);
  if (!product) {
    location.replace('#/');
    return h('div');
  }
  if (fresh) priceStore = store()?.id ?? null;
  const save = (fields) => change({ entity: 'items', entity_id: item.id, fields });
  const saveProduct = (fields) => change({ entity: 'products', entity_id: product.id, fields });
  const unitSelect = (attrs, value) => h('select', attrs,
    units.map((u) => h('option', { value: u, selected: u === value }, u ? t(`unit.${u}`) : '–')));

  const amount = h('input', {
    id: 'amount', type: 'text', inputmode: 'decimal', value: item.amount ?? '', placeholder: '–', class: 'amount',
    onchange: (e) => save({ amount: parseNumber(e.target.value) }),
  });
  const packageAmount = h('input', {
    id: 'package', type: 'text', inputmode: 'decimal', value: product.package_amount ?? '', placeholder: '–', class: 'amount',
    onchange: (e) => saveProduct({ package_amount: parseNumber(e.target.value) }),
  });
  const chosen = new Set(product.store_ids);
  const storeNames = state.data.stores.filter((s) => chosen.has(s.id)).map((s) => s.name);
  const category = state.data.categories.find((c) => c.id === product.category_id);
  const refund = state.data.stores.some((s) => s.vat_refund);

  return h('div', { class: 'screen item' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/' }, icon('back', 22), t('list.title')),
      h('button', {
        class: 'round danger', 'aria-label': t('item.remove'),
        onclick: () => {
          location.hash = '#/';
          change({ entity: 'items', entity_id: item.id, delete: true });
        },
      }, icon('trash', 20))),
    h('header', {},
      h('h1', {}, product.name),
      h('button', {
        class: 'link',
        onclick: async () => {
          const r = await ask({ title: t('item.rename'), value: product.name });
          if (r.action === 'ok' && r.value) saveProduct({ name: r.value });
        },
      }, t('item.rename'))),
    h('div', { class: 'card rows' },
      h('div', { class: 'row-field' }, h('label', { for: 'amount' }, t('field.amount')),
        h('span', { class: 'inputs' }, amount, unitSelect({ 'aria-label': t('field.unit'), onchange: (e) => save({ unit: e.target.value }) }, item.unit))),
      h('div', { class: 'row-field' }, h('label', { for: 'note' }, t('field.note')),
        h('input', { id: 'note', value: item.note, placeholder: t('item.note_placeholder'), onchange: (e) => save({ note: e.target.value }) })),
      h('div', { class: 'row-field' }, h('label', { for: 'category' }, t('field.category')),
        h('select', { id: 'category', onchange: (e) => saveProduct({ category_id: e.target.value }) },
          state.data.categories.map((c) => h('option', { value: c.id, selected: c.id === product.category_id }, c.name)))),
      h('div', { class: 'row-field' }, h('label', { for: 'package' }, t('item.package')),
        h('span', { class: 'inputs' }, packageAmount,
          unitSelect({ 'aria-label': t('item.package_unit'), onchange: (e) => saveProduct({ package_unit: e.target.value }) }, product.package_unit))),
      h('label', { class: 'row-field switch' }, h('span', {}, t('item.staple')),
        h('input', { type: 'checkbox', role: 'switch', checked: product.staple, onchange: (e) => saveProduct({ staple: e.target.checked }) })),
      refund && h('div', { class: 'row-field' }, h('label', { for: 'vat' }, t('item.vat')),
        h('select', { id: 'vat', onchange: (e) => saveProduct({ vat_rate: e.target.value || null }) },
          h('option', { value: '', selected: !product.vat_rate }, t('item.vat_category', { rate: t(`vat.${category?.vat_rate ?? 'reduced'}`) })),
          ['reduced', 'standard'].map((r) => h('option', { value: r, selected: r === product.vat_rate }, t(`vat.${r}`)))))),
    state.data.stores.length > 0 && h('section', {},
      h('h2', {}, t('item.stores')),
      h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('item.stores') },
        state.data.stores.map((s) => h('button', {
          class: 'chip', 'aria-pressed': String(chosen.has(s.id)),
          onclick: () => saveProduct({ store_ids: chosen.has(s.id) ? product.store_ids.filter((x) => x !== s.id) : [...product.store_ids, s.id] }),
        }, s.name)),
        h('button', { class: 'chip', 'aria-pressed': String(chosen.size === 0), onclick: () => saveProduct({ store_ids: [] }) }, t('item.anywhere'))),
      h('p', { class: 'hint' }, chosen.size === 0 ? t('item.anywhere_hint') : t('item.stores_hint', { stores: storeNames.join(', ') }))),
    priceSection(product));
}

// priceSection lists the latest price of each store, the cheapest by unit price first, a form for today's price, and
// every price recorded.
function priceSection(product) {
  if (state.data.stores.length === 0) return h('section', {}, h('h2', {}, t('item.prices_title')), h('p', { class: 'hint' }, t('item.no_stores')));
  const household = state.household.currency;
  const p = prices(state.data, household);
  const latest = state.data.stores
    .map((s) => ({ store: s, row: p.at(product, s) }))
    .filter((x) => x.row)
    .map((x) => ({ ...x, unit: p.comparable(x.row, product) }))
    .sort((a, b) => (a.unit ?? Infinity) - (b.unit ?? Infinity));
  const stores = new Map(state.data.stores.map((s) => [s.id, s]));
  const at = stores.get(priceStore) ?? state.data.stores[0];
  const last = p.at(product, at);
  const date = (iso) => new Date(iso).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });

  const price = h('input', { id: 'price', type: 'text', inputmode: 'decimal', required: true, autocomplete: 'off', placeholder: p.currencyOf(at), 'aria-label': t('item.price') });
  const amount = h('input', { type: 'text', inputmode: 'decimal', value: last?.package_amount ?? product.package_amount ?? 1, class: 'amount', 'aria-label': t('item.package') });
  const unit = h('select', { 'aria-label': t('item.package_unit') },
    units.filter(Boolean).map((u) => h('option', { value: u, selected: u === (last?.package_unit || product.package_unit || 'pc') }, t(`unit.${u}`))));

  return h('section', {},
    h('h2', {}, t('item.prices', { currency: household })),
    h('div', { class: 'card rows prices' },
      latest.map((x, i) => h('div', { class: 'row-field price-row' },
        h('span', { class: 'grow' },
          h('span', { class: 'store' }, x.store.name, i === 0 && latest.length > 1 && h('span', { class: 'badge' }, t('item.cheapest'))),
          h('span', { class: 'sub' }, `${formatAmount(x.row.package_amount, x.row.package_unit)} · ${date(x.row.at)}${x.store.vat_refund ? ` · ${t('item.without_vat')}` : ''}`)),
        h('span', { class: 'price' },
          h('span', { class: 'amount' }, money(x.row.price, p.currencyOf(x.store))),
          x.unit != null && h('span', { class: 'unit' }, perUnit(x.unit, per[x.row.package_unit]))))),
      h('form', {
        class: 'price-form',
        onsubmit: (e) => {
          e.preventDefault();
          const value = parseNumber(price.value);
          const size = parseNumber(amount.value);
          if (value == null || value < 0 || !(size > 0)) return;
          const changes = [{ entity: 'prices', entity_id: crypto.randomUUID(),
            fields: { product_id: product.id, store_id: at.id, price: value, package_amount: size, package_unit: unit.value, source: 'entered', at: new Date().toISOString() } }];
          // The first price sets the product's usual package.
          if (product.package_amount == null) changes.push({ entity: 'products', entity_id: product.id, fields: { package_amount: size, package_unit: unit.value } });
          // A screen waits with showing changes while a field has the focus.
          document.activeElement.blur();
          change(...changes);
        },
      },
      h('span', { class: 'price-at' },
        h('label', { for: 'price-store' }, t('item.price_at')),
        h('select', { id: 'price-store', onchange: (e) => { priceStore = e.target.value; render(); } },
          state.data.stores.map((s) => h('option', { value: s.id, selected: s.id === at.id }, s.name)))),
      h('span', { class: 'inputs' }, price, h('span', { class: 'for' }, t('item.for')), amount, unit),
      h('button', { class: 'primary' }, t('action.save')))),
    state.data.prices.some((x) => x.product_id === product.id) && h('details', { class: 'history' },
      h('summary', {}, t('item.history')),
      h('ul', {}, state.data.prices
        .filter((x) => x.product_id === product.id)
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((x) => h('li', {},
          h('span', { class: 'grow' }, `${date(x.at)} · ${stores.get(x.store_id)?.name ?? ''} · ${t(`source.${x.source}`)}`),
          h('span', {}, money(x.price, p.currencyOf(stores.get(x.store_id)))),
          h('button', {
            class: 'icon', 'aria-label': t('item.delete_price'),
            onclick: () => change({ entity: 'prices', entity_id: x.id, delete: true }),
          }, icon('close', 16)))))));
}
