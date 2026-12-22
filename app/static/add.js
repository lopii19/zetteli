// Adding to the list, from a sheet over it: type a product, with an amount and a note if need be, and pick it
// or create it.

import { addToList, aisles, categoryOrder, isChecked, isStaple, normalize, quantity, quickAdd, showing, suggestions } from './model.js';
import { formatAmount, h, icon, motion, parseNumber, t, toast } from './ui.js';
import { unitSelect } from './item.js';
import { change, render, state, store } from './state.js';

// sink lets a sheet go down, the one that adds with the keyboard, which goes as the field loses its focus, and then
// calls done. A sheet that sinks takes no more taps.
export function sink(done, sheet = document.getElementById('composer')) {
  document.activeElement.blur();
  sheet.inert = true;
  sheet.previousElementSibling.animate({ opacity: [1, 0] }, { duration: motion(300), fill: 'forwards' });
  sheet.animate([{}, { transform: 'translateY(calc(100% + var(--kb, 0px)))' }], { duration: motion(420), easing: 'cubic-bezier(0.38, 0.7, 0.125, 1)', fill: 'forwards' }).onfinish = () => sheet.isConnected && done();
}

// glow lights up a row of the screen for a moment, to show where what was just added went.
export function glow(row, delay = 0) {
  const lit = 'color-mix(in srgb, var(--accent) 28%, var(--card))';
  row?.animate([{ background: lit }, { background: lit, offset: 0.3 }, {}], { duration: motion(900), delay: motion(delay), fill: 'backwards' });
}

// composer is the sheet that the list's add button opens over it: it offers the products usually bought, or those that
// match what is typed, above the field, and takes an amount and a note below it, until Done closes it. The list keeps
// what is typed, whether the sheet is open, and what was added. The sheet and its form have an id, so that a redraw keeps them and the keyboard stays up.
export function composer(kept) {
  if (!kept.adding) return null;
  kept.q ??= '';
  kept.added ??= new Set();
  kept.amount ??= '';
  kept.unit ??= '';
  kept.note ??= '';
  // The items added while the sheet is open: they glow once it closes, to show where they went.
  kept.rows ??= new Set();
  const q = kept.q.trim();
  const parsed = quickAdd(q, state.data.products, state.data.units);
  const text = parsed.text;
  // Whatever is not a product's very name may also be a new product: "Garlic bread" beside "Garlic" with a note.
  const fresh = q && normalize(parsed.product?.name ?? '') !== normalize(text);
  const list = suggestions(state.data.products, parsed.product ? parsed.product.name : text);
  const categories = new Map(state.data.categories.map((c) => [c.id, c.name]));
  // A new product's categories come in the order the view has its aisles in.
  const order = categoryOrder(state.data.categories, store());
  // A category the store hides is left out: the new product would not show in its view.
  const choices = aisles(state.data.categories, store()).filter((c) => !store()?.hidden_categories?.includes(c.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const staples = state.data.products.filter((p) => isStaple(state.data, p)).length;
  const onList = (product) => state.data.items.some((i) => i.product_id === product.id && !isChecked(i));
  // The fields keep their focus through a redraw, so their text is set here.
  const set = (id, name, value) => {
    kept[name] = value;
    document.getElementById(id).value = value;
  };
  const clear = () => set('query', 'q', '');
  // The sheet sinks with the keyboard, which goes as the field loses its focus, and only then is it gone.
  const close = () => {
    if (kept.closing) return;
    kept.closing = true;
    sink(() => {
      clear();
      Object.assign(kept, { adding: false, closing: false, added: new Set(), amount: '', unit: '', note: '' });
      render();
      [...kept.rows].forEach((id, i) => glow(row(id), i * 90));
      kept.rows = new Set();
    });
  };
  const row = (id) => document.querySelector(`.items li[data-id="${id}"]`);
  // lift shows what was typed leave the field upward.
  const lift = () => {
    const field = document.getElementById('query');
    const box = field.getBoundingClientRect();
    const ghost = h('span', { class: 'lift', 'aria-hidden': 'true' }, field.value);
    Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, lineHeight: `${box.height}px` });
    document.body.append(ghost);
    ghost.animate([{}, { transform: 'translateY(-16px)', opacity: 0 }], { duration: motion(200), easing: 'ease-in' }).onfinish = () => ghost.remove();
  };

  // An amount in the field below that is no number, or one below zero, is said before anything is added.
  const invalid = () => {
    const off = kept.amount.trim() && (parseNumber(kept.amount) ?? -1) < 0;
    if (off) toast(t('error.invalid'), 'error');
    return off;
  };

  // What the fields below say counts before what was typed with the product, "2 Zitronen gelb".
  function add(product, typed) {
    if (invalid()) return;
    // An amount that is none, such as a typed "0", is left out: the server would refuse the item with it.
    const amount = parseNumber(kept.amount) > 0 ? parseNumber(kept.amount) : typed.amount;
    const fields = { amount: amount > 0 ? amount : null, unit: kept.unit || typed.unit, note: kept.note.trim() || typed.note };
    kept.added.add(product.id);
    set('add-amount', 'amount', '');
    set('add-unit', 'unit', '');
    set('add-note', 'note', '');
    const item = state.data.items.find((i) => i.product_id === product.id);
    // Nothing more is asked of what is on the list already: it is only shown.
    if (item && !isChecked(item) && fields.amount == null && (!fields.note || fields.note === item.note)) {
      kept.rows.add(item.id);
      return toast(t('add.already', { name: product.name }), 'info');
    }
    const isNew = !item;
    const [{ entity_id: id }] = change(addToList(state.data, product, fields, null, formatAmount));
    kept.rows.add(id);
    // A new row grows into its place in the list.
    const li = isNew && row(id);
    if (li) {
      li.animate([{ height: 0, minHeight: 0, marginBottom: `-${getComputedStyle(li.parentElement).rowGap}`, opacity: 0, overflow: 'hidden' }, { height: `${li.offsetHeight}px`, overflow: 'hidden' }],
        { duration: motion(260), easing: 'ease-out' });
    }
    const said = formatAmount(fields.amount, fields.unit);
    const name = said ? `${product.name} (${said})` : product.name;
    // What the store of the view does not sell is not in sight: the toast says where it is.
    const stores = showing(state.data, product);
    if (!store() || stores.includes(store()) || !stores.length) toast(t('add.added', { name }));
    else toast(t('add.added_at', { name, stores: stores.map((s) => s.name).join(', ') }));
  }

  function create(category) {
    if (invalid()) return;
    const id = crypto.randomUUID();
    lift();
    clear();
    // After an amount an iPhone does not begin the name with a capital, as it does when the name comes first.
    const name = q.startsWith(text) ? text : text[0].toUpperCase() + text.slice(1);
    change({ entity: 'products', entity_id: id, fields: { name, category_id: category.id, store_ids: [] } });
    add(state.data.products.find((p) => p.id === id), { ...quantity(q, state.data.units), note: '' });
    document.getElementById('query').focus();
  }

  // take puts a product into the field, to give it an amount or a note; an amount typed before it moves to its field.
  function take(product) {
    const typed = quantity(q, state.data.units);
    if (typed.amount != null && !kept.amount) {
      set('add-amount', 'amount', String(typed.amount));
      set('add-unit', 'unit', typed.unit);
    }
    set('query', 'q', product.name);
    document.getElementById('query').focus();
    render();
  }

  // A tap above the sheet while typing only puts the keyboard away, as elsewhere on an iPhone: what is typed stays.
  // The tap leaves the focus where it is until then. Going back, which clicks the backdrop from ui.js, still closes it.
  const outside = (e) => (e.isTrusted && document.activeElement?.closest('#composer') ? document.activeElement.blur() : close());

  return [
    h('div', { class: 'backdrop', onmousedown: (e) => e.preventDefault(), onclick: outside }),
    h('div', { id: 'composer', class: 'item-sheet composer', role: 'dialog', 'aria-label': t('add.title') },
      h('div', { class: 'sheet-head' },
        h('h2', {}, list.length > 0 && t(q ? 'add.suggestions' : 'add.usual')),
        // Restocking what is usually at home starts here, on its own screen.
        !q && staples > 0 && h('a', { class: 'link', href: '#/staples' }, t('staples.restock')),
        h('button', { type: 'button', class: 'pill', onclick: close }, t('action.done'))),
      h('ul', { class: 'quick' }, list.map((p) => {
        const added = kept.added.has(p.id);
        return h('li', {},
          h('button', { class: 'name', onclick: () => take(p) },
            onList(p) && !added && h('span', { class: 'dot', role: 'img', 'aria-label': t('add.on_list') }), p.name),
          h('button', {
            class: added ? 'added' : '',
            'aria-label': t(added ? 'add.added' : 'add.add', { name: p.name }),
            onclick: () => add(p, parsed.product === p ? parsed : { ...quantity(q, state.data.units), note: '' }),
          }, icon(added ? 'check' : 'plus', 18)));
      })),
      // A product the household does not have yet is made by choosing its category.
      fresh && [
        h('p', { class: 'new-label' }, icon('plus', 16), t('add.new', { name: text })),
        h('div', { class: 'chips', role: 'group', 'aria-label': t('field.category') },
          choices.map((c) => h('button', { class: 'chip', onclick: () => create(c) }, c.name)))],
      h('form', {
        id: 'add-form',
        onsubmit: (e) => {
          e.preventDefault();
          // The keyboard's key with nothing typed puts the keyboard away but keeps the sheet: only Done closes it.
          if (!q) {
            document.activeElement.blur();
          } else if (parsed.product) {
            if (invalid()) return;
            lift();
            clear();
            add(parsed.product, parsed);
          } else {
            // A product the household does not have is made by its category, above the field.
            toast(t('add.choose_category', { name: text }), 'info');
          }
        },
      },
      h('div', { class: 'field' },
        h('input', {
          id: 'query', type: 'search', enterkeyhint: 'done', autocomplete: 'off', autocapitalize: 'sentences',
          placeholder: t('add.placeholder'), 'aria-label': t('add.search'), value: kept.q,
          oninput: (e) => { kept.q = e.target.value; render(); },
        }),
        // The button stays in the form while it has nothing to add: without one, Enter would not send the form.
        h('button', { class: parsed.product ? '' : 'idle', 'aria-label': t('add.add', { name: parsed.product?.name ?? '' }) }, icon('plus', 24))),
      h('div', { class: 'details' },
        h('input', {
          id: 'add-amount', class: 'amount', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '–', 'aria-label': t('field.amount'), value: kept.amount,
          oninput: (e) => { kept.amount = e.target.value; },
        }),
        unitSelect({ id: 'add-unit', 'aria-label': t('field.unit'), onchange: (e) => { kept.unit = e.target.value; } }, kept.unit),
        h('input', {
          id: 'add-note', autocomplete: 'off', enterkeyhint: 'done', placeholder: t('field.note'), 'aria-label': t('field.note'), value: kept.note,
          oninput: (e) => { kept.note = e.target.value; },
        }))))];
}
