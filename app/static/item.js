// An item of the list, in a sheet over it: its amount, its note and what it costs today, which save at once. And a
// product's own sheet: its name, category, package, stores, staple, VAT and prices, which Save keeps.

import { dropChanges, normalize, packageUnits, planFor, prices, units } from './model.js';
import { entryName } from './plan.js';
import { formatAmount, h, icon, locale, money, openSheet, parseNumber, perUnit, plain, t, toast, unitName } from './ui.js';
import { change, render, state, store, undoable } from './state.js';

const per = { g: 'kg', kg: 'kg', ml: 'l', l: 'l', pc: 'pc' };
// How much − and + change an amount, by its unit.
const steps = { g: 100, ml: 100, kg: 0.5, l: 0.5 };

const date = (iso) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
// The units an amount on the list can have: the app's, the household's own, and the one it has, which the household
// may have renamed or deleted since.
const itemUnits = (current) => [...new Set([...units, ...state.data.units.map((u) => u.name).sort((a, b) => a.localeCompare(b)), current])];
export const unitSelect = (attrs, value, all = itemUnits(value)) => h('select', attrs,
  all.map((u) => h('option', { value: u, selected: u === value }, u ? unitName(u) : '–')));

// itemSheet rises over the list for the item tapped. The list keeps which item it is, and the store a price is
// entered for: the store of the list's view at first, else the one with the product's latest price.
export function itemSheet(item, product, kept) {
  const save = (fields) => change({ entity: 'items', entity_id: item.id, fields });
  const close = () => {
    kept.item = kept.priceStore = null;
    render();
  };
  const bump = (d) => {
    const next = Math.round(((item.amount ?? 0) + d * (steps[item.unit] ?? 1)) * 100) / 100;
    save({ amount: next > 0 ? next : null });
  };
  const p = prices(state.data, state.household.currency);
  const stores = state.data.stores;
  // No price is entered where the household follows none: anywhere, or in the view of a store without prices.
  const priced = state.household.prices === false || store()?.prices === false ? [] : stores.filter((s) => s.prices !== false);
  const at = priced.find((s) => s.id === kept.priceStore) ?? (priced.length ? store() : null) ?? priced.find((s) => p.at(product, s)) ?? priced[0];
  const last = at && p.at(product, at);
  const sold = stores.filter((s) => product.store_ids.includes(s.id)).map((s) => s.name);
  // record keeps what the product costs today at the store, to the cent. Without a price typed it is the last one, for
  // the package as it stands now: so a package entered wrong is set right. The first price sets the product's usual
  // package, unless it is sold loose and has none.
  const record = (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const [value, size] = [f.price.value.trim() ? parseNumber(f.price.value) : last?.price, parseNumber(f.size.value)];
    if (!(value > 0) || !(size > 0)) return toast(t('error.invalid'), 'error');
    const changes = [{ entity: 'prices', entity_id: crypto.randomUUID(),
      fields: { product_id: product.id, store_id: at.id, price: Math.round(value * 100) / 100, package_amount: size, package_unit: f.unit.value, source: 'entered', at: new Date().toISOString() } }];
    if (product.package_amount == null && !product.loose) changes.push({ entity: 'products', entity_id: product.id, fields: { package_amount: size, package_unit: f.unit.value } });
    f.price.value = '';
    change(...changes);
  };
  return [
    h('div', { class: 'backdrop', onclick: close }),
    h('div', { class: 'item-sheet', role: 'dialog', 'aria-label': product.name },
      h('div', { class: 'sheet-head' },
        h('div', {},
          h('h2', {}, product.name),
          h('span', { class: 'sub' }, [state.data.categories.find((c) => c.id === product.category_id)?.name, sold.join(', ')].filter(Boolean).join(' · '))),
        h('div', { class: 'buttons' },
          h('button', {
            class: 'round small danger', 'aria-label': t('item.remove'),
            onclick: () => { kept.item = null; undoable(t('undo.removed', { name: product.name }), ...dropChanges(state.data, item)); },
          }, icon('trash', 20)),
          h('button', { class: 'pill', onclick: close }, t('action.done')))),
      h('div', { class: 'stepper-row' },
        h('button', { class: 'round small', 'aria-label': t('item.less'), onclick: () => bump(-1) }, icon('minus', 18)),
        h('input', {
          id: 'amount', type: 'text', inputmode: 'decimal', value: plain(item.amount), placeholder: '–', 'aria-label': t('field.amount'),
          // Emptied or zero, the item has no amount; what is no amount is refused, and the field shows the old one again.
          onchange: (e) => {
            const n = parseNumber(e.target.value);
            if (e.target.value.trim() && (n == null || n < 0)) {
              e.target.value = plain(item.amount);
              toast(t('error.invalid'), 'error');
            } else save({ amount: n || null });
          },
        }),
        unitSelect({ 'aria-label': t('field.unit'), onchange: (e) => save({ unit: e.target.value }) }, item.unit),
        h('button', { class: 'round small', 'aria-label': t('item.more'), onclick: () => bump(1) }, icon('plus', 18))),
      h('input', {
        id: 'note', class: 'note-field', autocomplete: 'off', value: item.note, placeholder: t('item.note_placeholder'), 'aria-label': t('field.note'),
        onchange: (e) => save({ note: e.target.value }),
      }),
      forPlan(item),
      at ? h('form', { class: 'price-box', id: 'price-form', onsubmit: record },
        h('label', { class: 'label' }, t('item.price_at'), ' ',
          h('select', { onchange: (e) => { kept.priceStore = e.target.value; render(); } }, priced.map((s) => h('option', { value: s.id, selected: s.id === at.id }, s.name)))),
        h('div', { class: 'price-line' },
          h('input', {
            name: 'price', type: 'text', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': t('item.price'),
            placeholder: last ? money(last.price, p.currencyOf(at)) : p.currencyOf(at),
          }),
          h('span', {}, t('item.for')),
          h('input', { name: 'size', type: 'text', inputmode: 'decimal', class: 'size', value: plain(last?.package_amount ?? product.package_amount ?? 1), 'aria-label': t('item.package') }),
          unitSelect({ name: 'unit', 'aria-label': t('item.package_unit') }, last?.package_unit || product.package_unit || 'pc', packageUnits),
          h('button', { class: 'round small accent', 'aria-label': t('action.save') }, icon('check', 20))),
        h('span', { class: 'sub' }, last
          ? [t('item.last_price', { date: date(last.at) }), perUnit(p.shelf(last), per[last.package_unit])].join(' · ')
          : t('item.no_price')))
        : stores.length === 0 && h('p', { class: 'hint' }, t('item.no_stores')),
      h('div', { class: 'sheet-foot' },
        h('button', { class: 'link', onclick: () => productSheet(product.id) }, t('item.edit_product')))),
  ];
}

// forPlan lists the plan entries an item is for, each with how much it asked for and a link to it, and what was
// added by hand on top. An item for no entry has none.
function forPlan(item) {
  const fors = planFor(state.data, item);
  if (fors.length === 0) return null;
  const same = fors.every((f) => f.unit === item.unit);
  const extra = same && item.amount != null ? item.amount - fors.reduce((sum, f) => sum + (f.amount ?? 0), 0) : 0;
  return h('div', { class: 'item-for' },
    h('span', { class: 'label' }, t('item.for_plan')),
    h('ul', { class: 'card rows' },
      fors.map(({ entry, recipe, amount, unit }) => h('li', {},
        h('a', { class: 'row', href: `#/entry/${entry.id}` },
          icon('book', 18), h('span', { class: 'grow' }, entryName(entry, recipe)),
          h('span', { class: 'meta' }, formatAmount(amount, unit)), icon('chevron', 16)))),
      extra > 0 && h('li', {}, h('span', { class: 'row' },
        icon('plus', 18), h('span', { class: 'grow' }, t('item.by_hand')), h('span', { class: 'meta' }, `+${formatAmount(extra, item.unit)}`)))));
}

// productSheet changes a product in a sheet over the screen it is opened from. Nothing is kept until Save, a price
// taken out neither, and only what was changed is sent: what another phone changed meanwhile stays. Without an id it
// makes a new product, named name.
export function productSheet(id, name = '') {
  const fresh = !id;
  const product = fresh
    ? { id: crypto.randomUUID(), name, category_id: '', package_amount: null, package_unit: '', piece_grams: null, loose: false, staple: false, store_ids: [] }
    : state.data.products.find((x) => x.id === id);
  if (!product) return;
  const category = state.data.categories.find((c) => c.id === product.category_id);
  const refund = state.household.prices !== false && state.data.stores.some((s) => s.vat_refund);
  const chosen = new Set(product.store_ids);
  const gone = new Set();
  // Two products of one name would be one to the list and the receipts, so the form refuses a name another has.
  const nameField = h('input', { name: 'name', value: product.name, required: true, autocomplete: 'off', oninput: () => checkName() });
  const checkName = () => {
    const name = normalize(nameField.value);
    const taken = name && state.data.products.some((x) => x.id !== product.id && normalize(x.name) === name);
    nameField.setCustomValidity(taken ? t('products.name_taken') : '');
  };
  checkName();

  const chip = (label, on, pick) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), onclick: () => { pick(); drawStores(); } }, label);
  const stores = h('div', { class: 'field' });
  const drawStores = () => stores.replaceChildren(
    t('item.stores'),
    h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('item.stores') },
      chip(t('item.anywhere'), chosen.size === 0, () => chosen.clear()),
      state.data.stores.map((s) => chip(s.name, chosen.has(s.id), () => (chosen.has(s.id) ? chosen.delete(s.id) : chosen.add(s.id))))),
    chosen.size === 0 ? t('item.anywhere_hint') : t('item.stores_hint', { stores: state.data.stores.filter((s) => chosen.has(s.id)).map((s) => s.name).join(', ') }));
  drawStores();

  const form = h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      const f = form.elements;
      // A package or a weight that is no number is said, not taken for none: only nothing or 0 clears it.
      if ([f.package.value, f.piece.value].some((v) => v.trim() && (parseNumber(v) ?? -1) < 0)) return toast(t('error.invalid'), 'error');
      const next = {
        name: f.name.value.trim() || product.name,
        category_id: f.category.value,
        package_amount: parseNumber(f.package.value) > 0 ? parseNumber(f.package.value) : null,
        package_unit: f.unit.value,
        piece_grams: parseNumber(f.piece.value) > 0 ? parseNumber(f.piece.value) : null,
        loose: f.loose.checked,
        staple: f.staple.checked,
        store_ids: state.data.stores.filter((s) => chosen.has(s.id)).map((s) => s.id),
        ...(refund && { vat_rate: f.vat.value || null }),
      };
      const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      const sorted = (ids) => [...ids].sort();
      const fields = fresh ? next : Object.fromEntries(Object.entries(next).filter(([k, v]) => !(k === 'store_ids' ? same(sorted(v), sorted(product[k])) : same(v, product[k]))));
      const changes = [
        ...(Object.keys(fields).length ? [{ entity: 'products', entity_id: product.id, fields }] : []),
        ...[...gone].map((price) => ({ entity: 'prices', entity_id: price, delete: true })),
      ];
      if (changes.length) change(...changes);
      dialog.close();
    },
  },
  h('div', { class: 'sheet-head' },
    h('h2', {}, t(fresh ? 'products.new' : 'item.edit_product')),
    !fresh && h('button', {
      type: 'button', class: 'round small danger', 'aria-label': t('products.delete'),
      onclick: () => { dialog.close(); undoable(t('undo.deleted', { name: product.name }), { entity: 'products', entity_id: product.id, delete: true }); },
    }, icon('trash', 20))),
  h('label', { class: 'field' }, t('item.name'), nameField),
  // A new product's category is chosen, as in quick add: none is taken for it.
  h('label', { class: 'field' }, t('field.category'),
    h('select', { name: 'category', required: true },
      fresh && h('option', { value: '', selected: true, disabled: true }, '–'),
      state.data.categories.map((c) => h('option', { value: c.id, selected: c.id === product.category_id },
        c.store_id ? `${c.name} (${state.data.stores.find((s) => s.id === c.store_id)?.name})` : c.name)))),
  h('div', { class: 'pair' },
    h('div', { class: 'field' }, h('label', { for: 'package' }, t('item.usual_package')),
      h('span', { class: 'inputs' },
        h('input', { id: 'package', name: 'package', type: 'text', inputmode: 'decimal', value: plain(product.package_amount), placeholder: '–' }),
        unitSelect({ name: 'unit', 'aria-label': t('item.package_unit') }, product.package_unit, ['', ...packageUnits]))),
    h('label', { class: 'field' }, t('item.piece_grams'),
      h('input', { name: 'piece', type: 'text', inputmode: 'decimal', value: plain(product.piece_grams), placeholder: '–' }))),
  h('label', { class: 'switch-row' }, t('item.loose'), h('input', { name: 'loose', type: 'checkbox', role: 'switch', checked: !!product.loose })),
  state.data.stores.length > 0 && stores,
  h('label', { class: 'switch-row' }, t('item.staple'), h('input', { name: 'staple', type: 'checkbox', role: 'switch', checked: product.staple })),
  refund && h('label', { class: 'field' }, t('item.vat'),
    h('select', { name: 'vat' },
      h('option', { value: '', selected: !product.vat_rate }, t('item.vat_category', { rate: t(`vat.${category?.vat_rate ?? 'reduced'}`) })),
      ['reduced', 'standard'].map((r) => h('option', { value: r, selected: r === product.vat_rate }, t(`vat.${r}`))))),
  recorded(product, gone),
  h('div', { class: 'buttons' },
    h('button', { type: 'button', onclick: () => dialog.close() }, t('action.cancel')),
    h('button', { class: 'primary' }, t('action.save'))));
  const dialog = h('dialog', { class: 'sheet bottom product-sheet' }, form);
  dialog.addEventListener('close', () => dialog.remove());
  openSheet(dialog);
}

// recorded are a product's prices under one row, which says where it is cheapest: every price recorded, the latest
// first, each with its package and its unit price as its store shows them, and a bin that marks it in gone to take a
// wrong one back.
function recorded(product, gone) {
  const list = state.data.prices.filter((x) => x.product_id === product.id).sort((a, b) => b.at.localeCompare(a.at));
  if (!list.length) return null;
  const p = prices(state.data, state.household.currency);
  const stores = new Map(state.data.stores.map((s) => [s.id, s]));
  const latest = state.data.stores
    .map((s) => ({ store: s, row: p.at(product, s) }))
    .filter((x) => x.row)
    .map((x) => ({ ...x, unit: p.comparable(x.row, product) }))
    .sort((a, b) => (a.unit ?? Infinity) - (b.unit ?? Infinity));
  const cheapest = latest[0];
  return h('details', { class: 'more' },
    h('summary', {}, h('span', { class: 'grow' }, t('settings.prices')),
      cheapest && h('span', { class: 'meta' }, t('item.prices_from', { price: money(cheapest.row.price, p.currencyOf(cheapest.store)), store: cheapest.store.name })),
      icon('down', 16)),
    h('ul', {}, list.map((x) => {
      const row = h('li', {},
        h('span', { class: 'grow' }, [date(x.at), stores.get(x.store_id)?.name, t(`source.${x.source}`), formatAmount(x.package_amount, x.package_unit), perUnit(p.shelf(x), per[x.package_unit])].filter(Boolean).join(' · ')),
        latest.length > 1 && x.id === cheapest.row.id && h('span', { class: 'tag on_list' }, t('item.cheapest')),
        h('span', { class: 'amount' }, money(x.price, p.currencyOf(stores.get(x.store_id)))),
        h('button', {
          type: 'button', class: 'icon danger', 'aria-pressed': 'false', 'aria-label': t('item.delete_price'),
          onclick: (e) => {
            const on = !gone.delete(x.id);
            if (on) gone.add(x.id);
            row.classList.toggle('gone', on);
            e.currentTarget.setAttribute('aria-pressed', String(on));
          },
        }, icon('trash', 18)));
      return row;
    })),
    h('p', { class: 'hint' }, t('item.prices_hint')));
}
