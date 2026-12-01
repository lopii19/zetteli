// One product: an item of the list, with its amount and note, or a product opened from the settings, which can be
// deleted there entirely. Its name, category, stores and prices, and the details seldom changed: package, staple and
// VAT. Changes save at once.

import { prices, units } from './model.js';
import { formatAmount, h, icon, locale, money, parseNumber, perUnit, sure, t, tn } from './ui.js';
import { change, state, store } from './state.js';

// The store a price is entered for: the store of the list's view at first, then the one last chosen.
let priceStore = null;
// Which of the closed parts are open, kept while the screen is: every change draws it anew.
const open = { details: false, history: false };

const per = { g: 'kg', kg: 'kg', ml: 'l', l: 'l', pc: 'pc' };
// How much − and + change an amount, by its unit.
const steps = { g: 100, ml: 100, kg: 0.5, l: 0.5 };

export function itemScreen(id, { fresh }) {
  const item = state.data.items.find((i) => i.id === id);
  const product = item && state.data.products.find((p) => p.id === item.product_id);
  if (!product) {
    location.replace('#/');
    return h('div');
  }
  return productPage(product, item, fresh);
}

export function productScreen(id, { fresh }) {
  const product = state.data.products.find((p) => p.id === id);
  if (!product) {
    location.replace('#/settings/products');
    return h('div');
  }
  return productPage(product, null, fresh);
}

function productPage(product, item, fresh) {
  if (fresh) {
    priceStore = store()?.id ?? null;
    open.details = open.history = false;
  }
  const save = (fields) => change({ entity: 'items', entity_id: item.id, fields });
  const saveProduct = (fields) => change({ entity: 'products', entity_id: product.id, fields });
  const unitSelect = (attrs, value) => h('select', attrs,
    units.map((u) => h('option', { value: u, selected: u === value }, u ? t(`unit.${u}`) : '–')));
  const chosen = new Set(product.store_ids);
  const storeNames = state.data.stores.filter((s) => chosen.has(s.id)).map((s) => s.name);
  const category = state.data.categories.find((c) => c.id === product.category_id);
  const refund = state.data.stores.some((s) => s.vat_refund);
  const remember = (key) => (e) => { open[key] = e.target.open; };

  const topbar = item
    ? h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/' }, icon('back', 22), t('list.title')),
      h('button', {
        class: 'round danger', 'aria-label': t('item.remove'),
        onclick: () => {
          location.hash = '#/';
          change({ entity: 'items', entity_id: item.id, delete: true });
        },
      }, icon('trash', 20)))
    : h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/settings/products' }, icon('back', 22), t('products.title')),
      h('button', {
        class: 'round danger', 'aria-label': t('products.delete'),
        onclick: async () => {
          if (!await sure({ title: `${t('action.delete')}: ${product.name}`, detail: t('products.delete_detail') })) return;
          location.hash = '#/settings/products';
          change({ entity: 'products', entity_id: product.id, delete: true });
        },
      }, icon('trash', 20)));

  const bump = (d) => {
    const next = Math.round(((item.amount ?? 0) + d * (steps[item.unit] ?? 1)) * 100) / 100;
    save({ amount: next > 0 ? next : null });
  };

  return h('div', { class: 'screen item' },
    topbar,
    h('header', { class: 'product-head' },
      h('input', {
        class: 'name-field', value: product.name, required: true, 'aria-label': t('item.name'),
        onchange: (e) => e.target.value.trim() && saveProduct({ name: e.target.value.trim() }),
      }),
      h('label', { class: 'chip-select' },
        h('select', { 'aria-label': t('field.category'), onchange: (e) => saveProduct({ category_id: e.target.value }) },
          state.data.categories.map((c) => h('option', { value: c.id, selected: c.id === product.category_id }, c.name))),
        icon('down', 14))),
    item && h('div', { class: 'tiles one' },
      h('div', { class: 'tile' },
        h('label', { class: 'label', for: 'amount' }, t('field.amount')),
        h('div', { class: 'stepper-row' },
          h('button', { class: 'round small', 'aria-label': t('item.less'), onclick: () => bump(-1) }, icon('minus', 18)),
          h('input', {
            id: 'amount', type: 'text', inputmode: 'decimal', value: item.amount ?? '', placeholder: '–', class: 'amount',
            onchange: (e) => save({ amount: parseNumber(e.target.value) }),
          }),
          unitSelect({ 'aria-label': t('field.unit'), onchange: (e) => save({ unit: e.target.value }) }, item.unit),
          h('button', { class: 'round small', 'aria-label': t('item.more'), onclick: () => bump(1) }, icon('plus', 18)))),
      h('label', { class: 'tile' }, h('span', { class: 'label' }, t('field.note')),
        h('input', { class: 'note-field', value: item.note, placeholder: t('item.note_placeholder'), onchange: (e) => save({ note: e.target.value }) }))),
    priceTiles(product),
    state.data.stores.length > 0 && h('section', {},
      h('h2', {}, t('item.stores')),
      h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('item.stores') },
        h('button', { class: 'chip', 'aria-pressed': String(chosen.size === 0), onclick: () => saveProduct({ store_ids: [] }) }, t('item.anywhere')),
        state.data.stores.map((s) => h('button', {
          class: 'chip', 'aria-pressed': String(chosen.has(s.id)),
          onclick: () => saveProduct({ store_ids: chosen.has(s.id) ? product.store_ids.filter((x) => x !== s.id) : [...product.store_ids, s.id] }),
        }, s.name))),
      h('p', { class: 'hint' }, chosen.size === 0 ? t('item.anywhere_hint') : t('item.stores_hint', { stores: storeNames.join(', ') }))),
    h('details', { class: 'more', open: open.details, ontoggle: remember('details') },
      h('summary', {}, h('span', { class: 'grow' }, t('item.details')),
        h('span', { class: 'meta' }, [formatAmount(product.package_amount, product.package_unit) || '–',
          t(`vat.${product.vat_rate ?? category?.vat_rate ?? 'reduced'}`), product.staple && t('item.staple_short')].filter(Boolean).join(' · '))),
      h('div', { class: 'rows' },
        h('div', { class: 'row-field' }, h('label', { for: 'package' }, t('item.package')),
          h('span', { class: 'inputs' },
            h('input', {
              id: 'package', type: 'text', inputmode: 'decimal', value: product.package_amount ?? '', placeholder: '–', class: 'amount',
              onchange: (e) => saveProduct({ package_amount: parseNumber(e.target.value) }),
            }),
            unitSelect({ 'aria-label': t('item.package_unit'), onchange: (e) => saveProduct({ package_unit: e.target.value }) }, product.package_unit))),
        h('label', { class: 'row-field switch' }, h('span', {}, t('item.staple')),
          h('input', { type: 'checkbox', role: 'switch', checked: product.staple, onchange: (e) => saveProduct({ staple: e.target.checked }) })),
        refund && h('div', { class: 'row-field' }, h('label', { for: 'vat' }, t('item.vat')),
          h('select', { id: 'vat', onchange: (e) => saveProduct({ vat_rate: e.target.value || null }) },
            h('option', { value: '', selected: !product.vat_rate }, t('item.vat_category', { rate: t(`vat.${category?.vat_rate ?? 'reduced'}`) })),
            ['reduced', 'standard'].map((r) => h('option', { value: r, selected: r === product.vat_rate }, t(`vat.${r}`))))))),
    priceHistory(product, remember));
}

const date = (iso) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

// priceTiles are the latest price of each store, the cheapest by unit price first, then the stores without one, and
// the tile that enters today's price.
function priceTiles(product) {
  if (state.data.stores.length === 0) return h('section', {}, h('h2', {}, t('item.prices_title')), h('p', { class: 'hint' }, t('item.no_stores')));
  const p = prices(state.data, state.household.currency);
  const latest = state.data.stores
    .map((s) => ({ store: s, row: p.at(product, s) }))
    .filter((x) => x.row)
    .map((x) => ({ ...x, unit: p.comparable(x.row, product) }))
    .sort((a, b) => (a.unit ?? Infinity) - (b.unit ?? Infinity));
  const priced = new Set(latest.map((x) => x.store.id));
  const sold = (s) => product.store_ids.length === 0 || product.store_ids.includes(s.id);
  return h('section', {},
    h('h2', {}, t('item.prices', { currency: state.household.currency })),
    h('div', { class: 'price-tiles' },
      latest.map((x, i) => h('div', { class: i === 0 && latest.length > 1 ? 'price-row cheapest' : 'price-row' },
        h('span', { class: 'store' }, x.store.name, i === 0 && latest.length > 1 && h('span', { class: 'badge' }, t('item.cheapest'))),
        h('span', { class: 'amount' }, money(x.row.price, p.currencyOf(x.store))),
        h('span', { class: 'sub' }, [x.unit != null && perUnit(x.unit, per[x.row.package_unit]), date(x.row.at),
          x.store.vat_refund && t('item.without_vat')].filter(Boolean).join(' · ')))),
      state.data.stores.filter((s) => sold(s) && !priced.has(s.id)).map((s) => h('div', { class: 'price-row none' },
        h('span', { class: 'store' }, s.name), h('span', { class: 'amount' }, '–'), h('span', { class: 'sub' }, t('item.no_price')))),
      h('button', { class: 'price-add', onclick: () => priceSheet(product) }, icon('plus', 16), t('item.price_today'))));
}

// priceSheet enters what the product costs today at a store.
function priceSheet(product) {
  const p = prices(state.data, state.household.currency);
  const stores = state.data.stores;
  let at = stores.find((s) => s.id === priceStore) ?? stores[0];
  const last = p.at(product, at);
  const price = h('input', { id: 'price', type: 'text', inputmode: 'decimal', required: true, autocomplete: 'off', placeholder: p.currencyOf(at) });
  const amount = h('input', { id: 'price-amount', type: 'text', inputmode: 'decimal', value: last?.package_amount ?? product.package_amount ?? 1, class: 'amount' });
  const unit = h('select', { 'aria-label': t('item.package_unit') },
    units.filter(Boolean).map((u) => h('option', { value: u, selected: u === (last?.package_unit || product.package_unit || 'pc') }, t(`unit.${u}`))));
  const dialog = h('dialog', { class: 'sheet price-sheet' },
    h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const value = parseNumber(price.value);
        const size = parseNumber(amount.value);
        if (value == null || value < 0 || !(size > 0)) return;
        const changes = [{ entity: 'prices', entity_id: crypto.randomUUID(),
          fields: { product_id: product.id, store_id: at.id, price: value, package_amount: size, package_unit: unit.value, source: 'entered', at: new Date().toISOString() } }];
        // The first price sets the product's usual package.
        if (product.package_amount == null) changes.push({ entity: 'products', entity_id: product.id, fields: { package_amount: size, package_unit: unit.value } });
        dialog.close();
        change(...changes);
      },
    },
    h('div', { class: 'sheet-head' },
      h('h2', {}, t('item.price_today')),
      h('button', { type: 'button', class: 'link', onclick: () => dialog.close() }, t('action.cancel'))),
    h('div', { class: 'rows' },
      h('div', { class: 'row-field' }, h('label', { for: 'price-store' }, t('item.price_at')),
        h('select', {
          id: 'price-store',
          onchange: (e) => {
            at = stores.find((s) => s.id === e.target.value);
            priceStore = at.id;
            price.placeholder = p.currencyOf(at);
          },
        }, stores.map((s) => h('option', { value: s.id, selected: s.id === at.id }, s.name)))),
      h('div', { class: 'row-field' }, h('label', { for: 'price' }, t('item.price')), price),
      h('div', { class: 'row-field' }, h('label', { for: 'price-amount' }, t('item.for')), h('span', { class: 'inputs' }, amount, unit))),
    h('div', { class: 'buttons' }, h('button', { class: 'primary grow' }, t('action.save')))));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  price.focus();
}

// priceHistory is every price recorded, to take back a wrong one.
function priceHistory(product, remember) {
  const list = state.data.prices.filter((x) => x.product_id === product.id).sort((a, b) => b.at.localeCompare(a.at));
  if (!list.length) return null;
  const p = prices(state.data, state.household.currency);
  const stores = new Map(state.data.stores.map((s) => [s.id, s]));
  return h('details', { class: 'more history', open: open.history, ontoggle: remember('history') },
    h('summary', {}, h('span', { class: 'grow' }, t('item.history')), h('span', { class: 'meta' }, tn('item.entries', list.length))),
    h('ul', {}, list.map((x) => h('li', {},
      h('span', { class: 'grow' }, `${date(x.at)} · ${stores.get(x.store_id)?.name ?? ''} · ${t(`source.${x.source}`)}`),
      h('span', {}, money(x.price, p.currencyOf(stores.get(x.store_id)))),
      h('button', {
        class: 'icon', 'aria-label': t('item.delete_price'),
        onclick: () => change({ entity: 'prices', entity_id: x.id, delete: true }),
      }, icon('close', 16))))));
}
