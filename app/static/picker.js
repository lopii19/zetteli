// The picker chooses the product something means: one of the household's, a new one, or, where offered, none.

import { aisles, normalize, suggestions } from './model.js';
import { h, t } from './ui.js';
import { change, render, state } from './state.js';

// productPicker searches the products from name on, and keeps what is typed in kept.search while it shows. onChoose
// gets the product, or null for none when noneLabel offers it.
export function productPicker({ kept, name, onChoose, noneLabel }) {
  const q = (kept.search ?? name).trim();
  const choose = (product) => {
    delete kept.search;
    onChoose(product);
  };
  const list = suggestions(state.data.products, q, 6);
  return h('div', { class: 'picker' },
    h('input', { type: 'search', value: kept.search ?? name, 'aria-label': t('add.search'), oninput: (e) => { kept.search = e.target.value; render(); } }),
    h('div', { class: 'picker-results' },
      list.map((p) => h('button', { class: 'chip', onclick: () => choose(p) }, p.name)),
      q && !list.some((p) => normalize(p.name) === normalize(q)) && h('details', { class: 'new-product-picker' },
        h('summary', { class: 'chip dashed-text' }, t('add.new', { name: q })),
        h('div', { class: 'chips wrap' }, aisles(state.data.categories).map((c) => h('button', {
          class: 'chip',
          onclick: () => {
            const id = crypto.randomUUID();
            change({ entity: 'products', entity_id: id, fields: { name: q, category_id: c.id, store_ids: [] } });
            choose(state.data.products.find((p) => p.id === id));
          },
        }, c.name))))),
    noneLabel && h('button', { class: 'link small', onclick: () => choose(null) }, noneLabel));
}
