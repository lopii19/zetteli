// One item of the list: its amount and note, and its product's name, category and stores. Changes save at once.

import { units } from './model.js';
import { api, ask, fail, h, icon, t } from './ui.js';
import { change, path, state } from './state.js';

export function itemScreen(id) {
  const item = state.data.items.find((i) => i.id === id);
  const product = item && state.data.products.find((p) => p.id === item.product_id);
  if (!product) {
    location.replace('#/');
    return h('div');
  }
  const save = (body) => change('PUT', `/items/${item.id}`, { amount: item.amount, unit: item.unit, note: item.note, ...body }).catch(fail);
  const saveProduct = (body) => change('PUT', `/products/${product.id}`,
    { name: product.name, category_id: product.category_id, store_ids: product.store_ids, ...body }).catch(fail);

  const amount = h('input', {
    id: 'amount', type: 'text', inputmode: 'decimal', value: item.amount ?? '', placeholder: '–', class: 'amount',
    onchange: (e) => {
      const v = e.target.value.trim().replace(',', '.');
      save({ amount: v === '' ? null : Number(v) });
    },
  });
  const unit = h('select', { 'aria-label': t('field.unit'), onchange: (e) => save({ unit: e.target.value }) },
    units.map((u) => h('option', { value: u, selected: u === item.unit }, u ? t(`unit.${u}`) : '–')));
  const chosen = new Set(product.store_ids);
  const storeNames = state.data.stores.filter((s) => chosen.has(s.id)).map((s) => s.name);

  return h('div', { class: 'screen item' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/' }, icon('back', 22), t('list.title')),
      h('button', {
        class: 'round danger', 'aria-label': t('item.remove'),
        onclick: async () => {
          try {
            await api('DELETE', path(`/items/${item.id}`));
            location.hash = '#/';
          } catch (e) {
            fail(e);
          }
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
      h('div', { class: 'row-field' }, h('label', { for: 'amount' }, t('field.amount')), h('span', { class: 'inputs' }, amount, unit)),
      h('div', { class: 'row-field' }, h('label', { for: 'note' }, t('field.note')),
        h('input', { id: 'note', value: item.note, placeholder: t('item.note_placeholder'), onchange: (e) => save({ note: e.target.value }) })),
      h('div', { class: 'row-field' }, h('label', { for: 'category' }, t('field.category')),
        h('select', { id: 'category', onchange: (e) => saveProduct({ category_id: e.target.value }) },
          state.data.categories.map((c) => h('option', { value: c.id, selected: c.id === product.category_id }, c.name))))),
    state.data.stores.length > 0 && h('section', {},
      h('h2', {}, t('item.stores')),
      h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('item.stores') },
        state.data.stores.map((s) => h('button', {
          class: 'chip', 'aria-pressed': String(chosen.has(s.id)),
          onclick: () => saveProduct({ store_ids: chosen.has(s.id) ? product.store_ids.filter((x) => x !== s.id) : [...product.store_ids, s.id] }),
        }, s.name)),
        h('button', { class: 'chip', 'aria-pressed': String(chosen.size === 0), onclick: () => saveProduct({ store_ids: [] }) }, t('item.anywhere'))),
      h('p', { class: 'hint' }, chosen.size === 0 ? t('item.anywhere_hint') : t('item.stores_hint', { stores: storeNames.join(', ') }))));
}
