// Adding to the list: type a product, with an amount and a note if need be, and pick it or create it.

import { quantity, quickAdd, suggestions } from './model.js';
import { api, fail, formatAmount, h, icon, t, toast } from './ui.js';
import { load, path, state } from './state.js';

export function addScreen() {
  const added = new Set();
  let picking = false;
  const input = h('input', {
    id: 'query', type: 'search', autofocus: true, enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences',
    placeholder: t('add.placeholder'), 'aria-label': t('add.search'),
    oninput: () => { picking = false; refresh(); },
  });
  const results = h('div', { class: 'results' });

  const onList = (product) => state.data.items.some((i) => i.product_id === product.id && !i.checked);

  async function add(product, parsed) {
    try {
      await api('POST', path('/items'), { product_id: product.id, amount: parsed.amount, unit: parsed.unit, note: parsed.note ?? '' });
      await load();
      added.add(product.id);
      const amount = formatAmount(parsed.amount, parsed.unit);
      toast(t('add.added', { name: amount ? `${product.name} (${amount})` : product.name }));
    } catch (e) {
      fail(e);
    }
  }

  async function create(name, category, parsed) {
    try {
      const { id } = await api('POST', path('/products'), { name, category_id: category.id, store_ids: [] });
      await load();
      await add(state.data.products.find((p) => p.id === id), parsed);
      input.value = '';
      picking = false;
      refresh();
      input.focus();
    } catch (e) {
      fail(e);
    }
  }

  function refresh() {
    const q = input.value.trim();
    const parsed = quickAdd(q, state.data.products);
    const text = quantity(q).text;
    const list = suggestions(state.data.products, parsed.product ? parsed.product.name : text);
    const categories = new Map(state.data.categories.map((c) => [c.id, c.name]));
    const stores = new Map(state.data.stores.map((s) => [s.id, s.name]));
    results.replaceChildren(...[
      h('h2', {}, t(q ? 'add.suggestions' : 'add.usual')),
      list.length === 0 && !q && h('p', { class: 'hint' }, t('add.nothing_yet')),
      h('ul', { class: 'cards' }, list.map((p) => {
        const done = added.has(p.id);
        const meta = [categories.get(p.category_id), p.store_ids.length ? p.store_ids.map((s) => stores.get(s)).join(', ') : null].filter(Boolean).join(' · ');
        return h('li', { class: 'result' },
          h('span', { class: 'grow' }, h('span', { class: 'name' }, p.name), h('span', { class: 'sub' }, meta)),
          onList(p) && !done && h('span', { class: 'meta' }, t('add.on_list')),
          h('button', {
            class: done ? 'round small added' : 'round small accent',
            'aria-label': t(done ? 'add.added' : 'add.add', { name: p.name }),
            onclick: async () => {
              await add(p, parsed.product === p ? parsed : { ...quantity(q), note: '' });
              refresh();
            },
          }, icon(done ? 'check' : 'plus', 20)));
      })),
      q && !parsed.product && h('div', { class: 'new' },
        h('button', { class: 'new-product', 'aria-expanded': String(picking), onclick: () => { picking = !picking; refresh(); } },
          icon('plus', 20), h('span', { class: 'grow' }, t('add.new', { name: text })), h('span', { class: 'meta' }, t('add.pick_category'))),
        picking && h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('field.category') },
          state.data.categories.map((c) => h('button', { class: 'chip', onclick: () => create(text, c, parsed) }, c.name)))),
      h('p', { class: 'hint' }, t('add.hint'))].filter(Boolean));
  }

  refresh();
  return h('div', { class: 'screen add' },
    h('div', { class: 'topbar' },
      h('h1', { class: 'small' }, t('add.title')),
      h('a', { class: 'pill', href: '#/' }, t('action.done'))),
    h('form', {
      class: 'search',
      onsubmit: async (e) => {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) {
          location.hash = '#/';
          return;
        }
        const parsed = quickAdd(q, state.data.products);
        if (parsed.product) {
          await add(parsed.product, parsed);
          input.value = '';
        } else {
          picking = true;
        }
        refresh();
      },
    }, icon('search', 20), input),
    results);
}
