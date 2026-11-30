// The picker chooses the product something means: one of the household's, a new one, or, where offered, none.

import { suggestions } from './model.js';
import { h, t } from './ui.js';
import { change, state } from './state.js';

// productPicker searches the products from name on. onChoose gets the product, or null for none when noneLabel offers it.
export function productPicker({ name, onChoose, noneLabel }) {
  const choose = (product) => {
    // The screen shows the choice once the search field lets go of the focus.
    document.activeElement?.blur();
    onChoose(product);
  };
  const results = h('div', { class: 'picker-results' });
  const search = h('input', { type: 'search', value: name, 'aria-label': t('add.search'), oninput: () => fill(search.value) });
  function fill(q) {
    const list = suggestions(state.data.products, q, 6);
    results.replaceChildren(
      ...list.map((p) => h('button', { class: 'chip', onclick: () => choose(p) }, p.name)),
      ...[q.trim() && !list.some((p) => p.name.toLowerCase() === q.trim().toLowerCase()) && h('details', { class: 'new-product-picker' },
        h('summary', { class: 'chip dashed-text' }, t('add.new', { name: q.trim() })),
        h('div', { class: 'chips wrap' }, state.data.categories.map((c) => h('button', {
          class: 'chip',
          onclick: () => {
            const id = crypto.randomUUID();
            change({ entity: 'products', entity_id: id, fields: { name: q.trim(), category_id: c.id, store_ids: [] } });
            choose(state.data.products.find((p) => p.id === id));
          },
        }, c.name))))].filter(Boolean));
  }
  fill(name);
  return h('div', { class: 'picker' }, search, results, noneLabel && h('button', { class: 'link small', onclick: () => choose(null) }, noneLabel));
}
