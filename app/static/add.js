// Adding to the list: type a product, with an amount and a note if need be, and pick it or create it.

import { addToList, isChecked, quantity, quickAdd, suggestions } from './model.js';
import { formatAmount, h, icon, t, toast } from './ui.js';
import { change, render, state } from './state.js';

// The screen keeps what is typed, whether the categories for a new product show, and what it added.
export function addScreen(arg, kept) {
  kept.q ??= '';
  kept.added ??= new Set();
  const q = kept.q.trim();
  const parsed = quickAdd(q, state.data.products);
  const text = quantity(q).text;
  const list = suggestions(state.data.products, parsed.product ? parsed.product.name : text);
  const categories = new Map(state.data.categories.map((c) => [c.id, c.name]));
  const stores = new Map(state.data.stores.map((s) => [s.id, s.name]));
  const onList = (product) => state.data.items.some((i) => i.product_id === product.id && !isChecked(i));
  // clear empties the field for the next product. The field keeps its focus, so its text is set here.
  const clear = () => {
    kept.q = '';
    kept.picking = false;
    document.getElementById('query').value = '';
  };

  function add(product, parsed) {
    kept.added.add(product.id);
    change(addToList(state.data, product, parsed));
    const amount = formatAmount(parsed.amount, parsed.unit);
    toast(t('add.added', { name: amount ? `${product.name} (${amount})` : product.name }));
  }

  function create(category) {
    const id = crypto.randomUUID();
    clear();
    change({ entity: 'products', entity_id: id, fields: { name: text, category_id: category.id, store_ids: [] } });
    add(state.data.products.find((p) => p.id === id), parsed);
    document.getElementById('query').focus();
  }

  return h('div', { class: 'screen add' },
    h('div', { class: 'topbar' },
      h('h1', { class: 'small' }, t('add.title')),
      h('a', { class: 'pill', href: '#/' }, t('action.done'))),
    h('form', {
      class: 'search',
      onsubmit: (e) => {
        e.preventDefault();
        if (!q) {
          location.hash = '#/';
        } else if (parsed.product) {
          clear();
          add(parsed.product, parsed);
        } else {
          kept.picking = true;
          render();
        }
      },
    }, icon('search', 20), h('input', {
      id: 'query', type: 'search', autofocus: true, enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences',
      placeholder: t('add.placeholder'), 'aria-label': t('add.search'), value: kept.q,
      oninput: (e) => { kept.q = e.target.value; kept.picking = false; render(); },
    })),
    h('div', { class: 'results' },
      h('h2', {}, t(q ? 'add.suggestions' : 'add.usual')),
      list.length === 0 && !q && h('p', { class: 'hint' }, t('add.nothing_yet')),
      h('ul', { class: 'cards' }, list.map((p) => {
        const done = kept.added.has(p.id);
        const meta = [categories.get(p.category_id), p.store_ids.length ? p.store_ids.map((s) => stores.get(s)).join(', ') : null].filter(Boolean).join(' · ');
        return h('li', { class: 'result' },
          h('span', { class: 'grow' }, h('span', { class: 'name' }, p.name), h('span', { class: 'sub' }, meta)),
          onList(p) && !done && h('span', { class: 'meta' }, t('add.on_list')),
          h('button', {
            class: done ? 'round small added' : 'round small accent',
            'aria-label': t(done ? 'add.added' : 'add.add', { name: p.name }),
            onclick: () => add(p, parsed.product === p ? parsed : { ...quantity(q), note: '' }),
          }, icon(done ? 'check' : 'plus', 20)));
      })),
      q && !parsed.product && h('div', { class: 'new' },
        h('button', { class: 'new-product', 'aria-expanded': String(!!kept.picking), onclick: () => { kept.picking = !kept.picking; render(); } },
          icon('plus', 20), h('span', { class: 'grow' }, t('add.new', { name: text })), h('span', { class: 'meta' }, t('add.pick_category'))),
        kept.picking && h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('field.category') },
          state.data.categories.map((c) => h('button', { class: 'chip', onclick: () => create(c) }, c.name)))),
      h('p', { class: 'hint' }, t('add.hint'))));
}
