// Adding to the list, from a sheet over it: type a product, with an amount and a note if need be, and pick it
// or create it.

import { addToList, isChecked, isStaple, quantity, quickAdd, suggestions } from './model.js';
import { formatAmount, h, icon, t, toast, tn } from './ui.js';
import { change, render, state } from './state.js';

// composer is the sheet that the list's add button opens over it: it offers the products usually bought, or those that
// match what is typed, above the field, until Done closes it. The list keeps what is typed, whether the sheet is open,
// and what was added. The sheet and its form have an id, so that a redraw keeps them and the keyboard stays up.
export function composer(kept) {
  if (!kept.adding) return null;
  kept.q ??= '';
  kept.added ??= new Set();
  const q = kept.q.trim();
  const parsed = quickAdd(q, state.data.products);
  const text = quantity(q).text;
  const list = suggestions(state.data.products, parsed.product ? parsed.product.name : text, 5);
  const categories = new Map(state.data.categories.map((c) => [c.id, c.name]));
  const staples = state.data.products.filter((p) => isStaple(state.data, p)).length;
  const onList = (product) => state.data.items.some((i) => i.product_id === product.id && !isChecked(i));
  // clear empties the field for the next product. The field keeps its focus, so its text is set here.
  const clear = () => {
    kept.q = '';
    document.getElementById('query').value = '';
  };
  const close = () => {
    clear();
    kept.adding = false;
    kept.added = new Set();
    render();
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

  return [
    h('div', { class: 'backdrop', onclick: close }),
    h('div', { id: 'composer', class: 'item-sheet composer', role: 'dialog', 'aria-label': t('add.title') },
      h('h2', {}, t(q ? 'add.suggestions' : 'add.usual')),
      h('ul', { class: 'cards suggestions' }, list.map((p) => {
        const added = kept.added.has(p.id);
        return h('li', { class: 'row card result' },
          h('span', { class: 'lines' }, h('span', { class: 'name' }, p.name), h('span', { class: 'sub' }, categories.get(p.category_id))),
          onList(p) && !added && h('span', { class: 'meta' }, t('add.on_list')),
          h('button', {
            class: added ? 'round small added' : 'round small accent',
            'aria-label': t(added ? 'add.added' : 'add.add', { name: p.name }),
            onclick: () => add(p, parsed.product === p ? parsed : { ...quantity(q), note: '' }),
          }, icon(added ? 'check' : 'plus', 20)));
      })),
      // Restocking what is usually at home starts here, on its own screen.
      !q && staples > 0 && h('a', { class: 'row card', href: '#/staples' },
        h('span', { class: 'glyph' }, icon('home', 18)),
        h('span', { class: 'lines' }, h('span', { class: 'name' }, t('staples.restock')), h('span', { class: 'sub' }, tn('staples.count', staples))),
        icon('chevron', 18)),
      // A product the household does not have yet is made by choosing its category.
      q && !parsed.product && [
        h('p', { class: 'new-label' }, icon('plus', 16), t('add.new', { name: text })),
        h('div', { class: 'chips', role: 'group', 'aria-label': t('field.category') },
          state.data.categories.map((c) => h('button', { class: 'chip', onclick: () => create(c) }, c.name)))],
      h('form', {
        id: 'add-form',
        class: 'idea',
        onsubmit: (e) => {
          e.preventDefault();
          if (!q) {
            close();
          } else if (parsed.product) {
            clear();
            add(parsed.product, parsed);
          }
        },
      },
      h('input', {
        id: 'query', type: 'search', enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences',
        placeholder: t('add.placeholder'), 'aria-label': t('add.search'), value: kept.q,
        oninput: (e) => { kept.q = e.target.value; render(); },
      }),
      h('button', { type: 'button', class: 'pill', onclick: close }, t('action.done'))))];
}
