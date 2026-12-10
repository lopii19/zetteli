// The settings: an overview, and a page for each part of the household and for the user's account.

import { aisles, categoryOrder, normalize } from './model.js';
import { productSheet } from './item.js';
import { accents, api, ask, day, fail, h, icon, languages, locale, money, nav, openSheet, parseNumber, reason, sortable, sure, swatchOf, t, tn, toast, today } from './ui.js';
import { applyLook, change, chooseHousehold, colourOf, listed, path, refreshMe, render, setView, state, sync, undoable } from './state.js';
import { status } from './list.js';
import { askFolder, folderTaken } from './recipes.js';

// The members and, for an admin, the stays that let guests in, fetched when settings open: they change seldom and only
// online.
let members = null;
let stays = [];

async function loadMembers() {
  members = await api('GET', path('/members'));
  stays = state.household.role === 'admin' ? await api('GET', path('/stays')) : [];
}

export async function settingsScreen(arg, kept) {
  const admin = state.household.role === 'admin';
  if (!kept.asked || !members) await loadMembers().catch(() => { members = null; });
  kept.asked = true;
  const [page, id] = arg.split('/');
  const store = page === 'stores' && state.data.stores.find((x) => x.id === id);
  const pages = {
    stores: () => (store ? [store.name, storePage(store, admin)] : [t('settings.stores_aisles'), storeList(admin)]),
    categories: () => [t('settings.categories'), categories(admin)],
    products: () => [t('products.title'), products()],
    recipes: () => [t('recipes.title'), recipeFolders(), admin && sourcesSection()],
    members: () => [t('members.title'), membersSection(admin)],
    account: () => [state.me.name, account()],
  };
  if (!pages[page]) return overview();
  const [title, ...content] = pages[page]();
  const [back, backTitle] = store ? ['#/settings/stores', t('settings.stores_aisles')] : ['#/settings', t('settings.title')];
  return h('div', { class: 'screen settings' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: back }, icon('back', 22), backTitle), page === 'account' && logout(), store && admin && deleteStore(store)),
    store && admin ? storeName(store) : h('h1', {}, title),
    content);
}

// logout signs the user out, after forget has dropped what the phone keeps: the red button at the top of a screen.
const logout = () => h('form', { method: 'post', action: '/logout', onsubmit: forget }, h('button', { class: 'round danger', 'aria-label': t('nav.logout') }, icon('logout', 20)));

// householdSub is a household in a line: the user's role in it, how many members it has and its currency.
const householdSub = (x) => [t(`role.${x.role}`), x.members && tn('households.members', x.members), x.currency].filter(Boolean).join(' · ');

// overview leads to the user's own settings and to each part of the household's, with what it holds. The household's
// card switches to another one and has its accent, which each member chooses for themselves.
function overview() {
  const row = (href, glyph, title, sub) => h('li', {}, h('a', { class: 'row', href },
    h('span', { class: 'glyph' }, icon(glyph, 18)),
    h('span', { class: 'lines' }, h('span', { class: 'name' }, title), sub && h('span', { class: 'sub' }, sub)),
    icon('chevron', 16)));
  const staples = state.data.categories.filter((c) => c.staple).map((c) => c.name);
  const review = state.data.receipts.filter((r) => r.state === 'review').length;
  return h('div', { class: 'screen settings' },
    nav('settings', state.household),
    h('h1', {}, t('settings.title')),
    status(true),
    h('a', { class: 'row card', href: '#/settings/account' },
      avatar(state.me, 'avatar who'),
      h('span', { class: 'lines' },
        h('span', { class: 'name' }, state.me.name),
        h('span', { class: 'sub' }, t(state.me.local || state.me.account_url ? 'settings.account_sub' : 'settings.account_sub_plain'))),
      icon('chevron', 18)),
    h('section', {},
      h('h2', {}, t('settings.household')),
      h('div', { class: 'card household' },
        h('div', { class: 'row' },
          h('span', { class: 'glyph' }, icon('home', 24)),
          h('span', { class: 'lines' }, h('span', { class: 'name' }, state.household.name), h('span', { class: 'sub' }, householdSub(state.household))),
          h('button', { class: 'pill', onclick: householdsSheet }, t('households.switch'))),
        swatches(t('field.accent'), state.household.accent, saveAccent, (colour) => {
          localStorage.setItem('accent', colour);
          dispatchEvent(new Event('themechange'));
        }),
        state.household.role === 'admin' && h('label', { class: 'row-field switch' }, h('span', {}, t('settings.prices')),
          h('input', { type: 'checkbox', role: 'switch', checked: state.household.prices !== false, onchange: (e) => setHousehold(state.household, 'prices', e.target.checked) })),
        state.household.role === 'admin' && h('div', { class: 'row-field' },
          h('button', { type: 'button', class: 'grow', onclick: detailsSheet }, t('households.edit')), icon('chevron', 18))),
      h('ul', { class: 'card rows' },
        row('#/settings/stores', 'store', t('settings.stores_aisles'), tn('settings.store_count', state.data.stores.length)),
        row('#/settings/categories', 'grid', t('settings.categories'),
          [tn('settings.category_count', state.data.categories.length), staples.length > 0 && t('settings.staples_named', { names: staples.join(', ') })].filter(Boolean).join(' · ')),
        row('#/settings/products', 'list', t('products.title'), tn('products.count', state.data.products.length)),
        row('#/settings/recipes', 'book', t('recipes.title'),
          [tn('settings.folder_count', state.data.folders.length), state.data.sources.length > 0 && tn('settings.source_count', state.data.sources.length)].filter(Boolean).join(' · ')),
        state.household.prices !== false && row('#/receipts', 'receipt', t('receipts.title'), review > 0 ? `${t('receipts.to_review')}: ${review}` : t('receipts.import_hint')),
        row('#/settings/members', 'users', t('members.title'), members?.map((m) => m.name).join(', ')),
        state.me.admin && row('/instance', 'server', t('instance.title'), t('settings.instance_sub')))));
}

// saveAccent keeps the colour the member chose for the household; the phone goes back to the old one if the server refuses.
async function saveAccent(accent) {
  try {
    await api('PUT', path('/accent'), { accent });
    await refreshMe();
  } catch (e) {
    fail(e);
    applyLook();
  }
}

// categories are the household's categories in the order of the view "All", which its admins drag, rename, delete,
// add to and mark as usually at home.
function categories(admin) {
  const saveOrder = (ids) => change(...ids.map((id, i) => ({ entity: 'categories', entity_id: id, fields: { position: i + 1 } })));
  return h('section', { class: 'stack-l' },
    orderList(state.data.categories, admin, saveOrder, {
      add: t('settings.add_category'),
      addName: (name) => addCategory(name),
      extra: (c) => [
        c.store_id && h('span', { class: 'tag' }, state.data.stores.find((s) => s.id === c.store_id)?.name),
        h('button', {
          class: 'icon staple', 'aria-pressed': String(!!c.staple), disabled: !admin, 'aria-label': t('settings.staple_toggle', { name: c.name }),
          onclick: () => change({ entity: 'categories', entity_id: c.id, fields: { staple: !c.staple } }),
        }, icon('home', 18)),
      ],
    }),
    h('p', { class: 'hint' }, t(admin ? 'settings.categories_hint' : 'settings.categories_hint_member')));
}

// categoryTaken is whether another category of the household, or aisle of the same store, has the name; a store's
// aisle may have the name of one of the household's or of another store's.
const categoryTaken = (name, storeID, except) => state.data.categories.some((c) => c.id !== except?.id
  && (c.store_id ?? null) === (storeID ?? null) && normalize(c.name) === normalize(name));

// addCategory makes a category of the household, or an aisle only store has, which goes last in the store's order.
function addCategory(name, store = null) {
  if (categoryTaken(name, store?.id)) return toast(t('error.duplicate'), 'error');
  const id = crypto.randomUUID();
  const position = Math.max(0, ...state.data.categories.map((c) => c.position)) + 1;
  return change({ entity: 'categories', entity_id: id, fields: { name, position, store_id: store?.id ?? null } },
    ...(store?.category_order.length ? [{ entity: 'stores', entity_id: store.id, fields: { category_order: [...store.category_order, id] } }] : []));
}

// addRow is the last row of a list: what is typed into it is added with Enter or the plus.
const addRow = (label, add, placeholder = label) => h('form', {
  class: 'add-row',
  onsubmit: (e) => {
    e.preventDefault();
    const input = e.target.elements.added;
    const name = input.value.trim();
    if (!name) return;
    input.value = '';
    add(name);
  },
}, h('button', { 'aria-label': label }, icon('plus', 18)), h('input', { name: 'added', autocomplete: 'off', enterkeyhint: 'done', placeholder, 'aria-label': label }));

const bin = (name, remove) => h('button', { class: 'icon danger', 'aria-label': t('settings.delete', { name }), onclick: remove }, icon('trash', 18));

// orderList is an order of categories, which an admin drags by the handle or moves with the arrow keys on it. A
// category own says is the list's own is renamed in its row and removed by its bin. extra draws what follows the
// name, and the last row adds a category by its name.
function orderList(order, admin, saveOrder, { own = () => true, extra = () => null, add, addName }) {
  const move = (e, i) => {
    const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!d || !order[i + d]) return;
    e.preventDefault();
    const ids = order.map((c) => c.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    saveOrder(ids);
    // Drawn again, the row has moved and lost the focus: it gets it back, so the next key moves it on.
    setTimeout(() => document.querySelector(`.order [data-id="${order[i].id}"] .handle`)?.focus());
  };
  const rename = (c, e) => {
    const name = e.target.value.trim();
    const taken = name && categoryTaken(name, c.store_id, c);
    if (taken) toast(t('error.duplicate'), 'error');
    // A default category shows in the member's language: left unchanged it keeps the name the household has.
    if (name && !taken && name !== c.name) change({ entity: 'categories', entity_id: c.id, fields: { name } });
    else e.target.value = c.name;
  };
  // The server refuses a category with products, so the phone says so before.
  const remove = (c) => (state.data.products.some((p) => p.category_id === c.id)
    ? toast(t('error.in_use'), 'error')
    : undoable(t('undo.deleted', { name: c.name }), { entity: 'categories', entity_id: c.id, delete: true }));
  return h('div', { class: 'card' },
    h('ol', { class: 'order', onpointerdown: admin && sortable(saveOrder) }, order.map((c, i) => h('li', { 'data-id': c.id },
      admin && h('button', { class: 'handle', 'aria-label': t('settings.move', { name: c.name }), onkeydown: (e) => move(e, i) }, icon('grip', 18)),
      admin && own(c)
        ? h('input', { class: 'name', value: c.name, autocomplete: 'off', enterkeyhint: 'done', 'aria-label': t('settings.name_of', { name: c.name }), onchange: (e) => rename(c, e) })
        : h('span', { class: 'name' }, c.name),
      extra(c),
      admin && own(c) && bin(c.name, () => remove(c))))),
    admin && addRow(add, addName));
}

// The search on the products page, kept while it is open.
let productQuery = '';

// products lists every product of the household, to open one and change or delete it.
function products() {
  const onList = new Set(state.data.items.filter((i) => !i.checked_at).map((i) => i.product_id));
  const categoryNames = new Map(state.data.categories.map((c) => [c.id, c.name]));
  const q = normalize(productQuery);
  const shown = state.data.products.filter((p) => !q || normalize(p.name).includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  return [
    h('label', { class: 'search' }, icon('search', 18), h('input', {
      type: 'search', autocomplete: 'off', placeholder: t('products.search'), 'aria-label': t('products.search'), value: productQuery,
      oninput: (e) => { productQuery = e.target.value; render(); },
    })),
    h('ul', { class: 'card rows', hidden: shown.length === 0 }, shown.map((p) => h('li', {}, h('button', { class: 'row', onclick: () => productSheet(p.id) },
      h('span', { class: 'lines' }, h('span', { class: 'name' }, p.name),
        h('span', { class: 'sub' }, [categoryNames.get(p.category_id), onList.has(p.id) && t('products.on_list')].filter(Boolean).join(' · '))),
      icon('chevron', 16))))),
    state.data.products.length === 0 && h('p', { class: 'hint' }, t('products.empty')),
    h('button', { class: 'row dashed', onclick: () => productSheet(null, productQuery.trim()) }, icon('plus', 20), h('span', { class: 'name' }, t('products.new'))),
  ];
}

// storeList leads to each store's page, with whether it has aisles of its own and, where the household follows prices,
// its currency and its VAT refund.
function storeList(admin) {
  const sub = (x) => [t(x.category_order.length ? 'settings.own_aisles' : 'settings.default_aisles'),
    ...(state.household.prices === false ? [] : [x.currency, x.vat_refund && t('settings.vat_refund'), x.prices === false && t('settings.no_prices')])]
    .filter(Boolean).join(' · ');
  // The stores stand in the order of the list's views, which an admin drags.
  const saveOrder = (ids) => change(...ids.map((id, i) => ({ entity: 'stores', entity_id: id, fields: { position: i + 1 } })));
  return [
    state.data.stores.length > 0 && h('ol', { class: 'card order stores', onpointerdown: admin && sortable(saveOrder) }, state.data.stores.map((x) => h('li', { 'data-id': x.id },
      admin && state.data.stores.length > 1 && h('button', { class: 'handle', 'aria-label': t('settings.move', { name: x.name }) }, icon('grip', 18)),
      h('a', { class: 'row', href: `#/settings/stores/${x.id}` },
        h('span', { class: 'glyph' }, icon('store', 18)),
        h('span', { class: 'lines' }, h('span', { class: 'name' }, x.name), h('span', { class: 'sub' }, sub(x))),
        icon('chevron', 16))))),
    admin && h('button', {
      class: 'row dashed',
      onclick: async () => {
        const r = await ask({ title: t('settings.add_store'), placeholder: t('settings.store_placeholder'), ok: t('action.add'), refuse: (name) => (storeTaken(name) ? t('settings.store_taken') : '') });
        if (r.action !== 'ok' || !r.value) return;
        const id = crypto.randomUUID();
        const position = Math.max(0, ...state.data.stores.map((x) => x.position)) + 1;
        change({ entity: 'stores', entity_id: id, fields: { name: r.value, position, category_order: [] } });
        location.hash = `#/settings/stores/${id}`;
      },
    }, icon('plus', 20), h('span', { class: 'name' }, t('settings.add_store'))),
  ];
}

// storePage is a store's aisles, the household's and those only it has, in the order its admins drag them to, and
// whether it has prices, with its currency and VAT refund.
function storePage(store, admin) {
  const own = aisles(state.data.categories, store);
  const byID = new Map(own.map((c) => [c.id, c]));
  const order = categoryOrder(own, store).map((id) => byID.get(id));
  const saveOrder = (ids) => change({ entity: 'stores', entity_id: store.id, fields: { category_order: ids } });
  return [
    h('section', { class: 'stack-l' },
      h('div', { class: 'section-head' },
        h('h2', {}, t('settings.aisles', { store: store.name })),
        admin && h('span', { class: 'hint' }, t('settings.drag'))),
      orderList(order, admin, saveOrder, {
        own: (c) => c.store_id,
        add: t('settings.add_aisle', { store: store.name }),
        addName: (name) => addCategory(name, store),
      }),
      h('p', { class: 'hint' }, t('settings.aisles_hint'))),
    admin && state.household.prices !== false && storeSettings(store),
  ];
}

// storeTaken is whether a store other than except has the name: two of one name could not be told apart in the views.
const storeTaken = (name, except) => state.data.stores.some((s) => s.id !== except?.id && normalize(s.name) === normalize(name));

// storeName is a store's name to change in place of the title, for its admins, and deleteStore the red bin above it.
const storeName = (store) => h('input', {
  class: 'title-field', value: store.name, required: true, autocomplete: 'off', enterkeyhint: 'done', 'aria-label': t('settings.name_of', { name: store.name }),
  onchange: (e) => {
    const name = e.target.value.trim();
    const taken = name && storeTaken(name, store);
    if (taken) toast(t('settings.store_taken'), 'error');
    if (name && !taken && name !== store.name) change({ entity: 'stores', entity_id: store.id, fields: { name } });
    else e.target.value = store.name;
  },
});

const deleteStore = (store) => h('button', {
  class: 'round danger', 'aria-label': t('action.delete'),
  onclick: () => {
    // The list leaves a store that is gone: items checked off there would name it.
    if (state.view === store.id) setView('');
    location.hash = '#/settings/stores';
    undoable(t('undo.deleted', { name: store.name }), { entity: 'stores', entity_id: store.id, delete: true });
  },
}, icon('trash', 20));

// storeSettings are whether a store has prices, and its currency and VAT refund: a store abroad has its own currency,
// and where the VAT can be claimed back, prices compare without it.
function storeSettings(store) {
  const save = (fields) => change({ entity: 'stores', entity_id: store.id, fields });
  const household = state.household.currency;
  const currency = store.currency ?? household;
  const rate = state.data.rates?.[currency];
  const number = (id, label, field, suffix) => h('div', { class: 'row-field' }, h('label', { for: id }, label),
    h('span', { class: 'inputs' },
      h('input', { id, type: 'text', inputmode: 'decimal', class: 'amount', value: store[field] ?? '', placeholder: '–',
        onchange: (e) => save({ [field]: parseNumber(e.target.value) }) }),
      h('span', { class: 'suffix' }, suffix)));
  const on = store.prices !== false;
  const switchRow = h('label', { class: 'row-field switch' }, h('span', {}, t('settings.prices')),
    h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: (e) => save({ prices: e.target.checked }) }));
  if (!on) {
    return h('section', {}, h('h2', {}, t('settings.prices')), h('div', { class: 'card rows' }, switchRow),
      h('p', { class: 'hint' }, t('settings.store_prices_hint')));
  }
  return h('section', {},
    h('h2', {}, t('settings.currency_vat')),
    h('div', { class: 'card rows' },
      switchRow,
      h('div', { class: 'row-field' }, h('label', { for: 'currency' }, t('field.currency')),
        h('input', { id: 'currency', class: 'amount', maxlength: 3, autocapitalize: 'characters', value: store.currency ?? '', placeholder: household,
          onchange: (e) => {
            const value = e.target.value.trim().toUpperCase();
            // A currency nobody has gets no rate, so the store's prices would never compare.
            if (value && !Intl.supportedValuesOf('currency').includes(value)) {
              e.target.value = store.currency ?? '';
              return toast(t('error.invalid'), 'error');
            }
            return save({ currency: value && value !== household ? value : null });
          } })),
      currency !== household && h('div', { class: 'row-field' }, h('span', {}, t('settings.rate')),
        h('span', { class: 'meta' }, rate ? `1 ${currency} = ${money(rate, household)}` : t('settings.rate_missing'))),
      h('label', { class: 'row-field switch' }, h('span', {}, t('settings.vat_refund')),
        h('input', { type: 'checkbox', role: 'switch', checked: store.vat_refund, onchange: (e) => save({ vat_refund: e.target.checked }) })),
      store.vat_refund && [
        number('vat-reduced', t('settings.vat_reduced'), 'vat_reduced', '%'),
        number('vat-standard', t('settings.vat_standard'), 'vat_standard', '%'),
        number('vat-minimum', t('settings.vat_minimum'), 'vat_minimum', currency),
      ]),
    h('p', { class: 'hint' }, t(store.vat_refund ? 'settings.vat_hint_on' : 'settings.vat_hint_off')));
}

// recipeFolders are the folders the household sorts its recipes into. A recipe goes into one on its own page.
function recipeFolders() {
  const count = (f) => state.data.recipes.filter((r) => r.folder_id === f.id).length;
  const folders = [...state.data.folders].sort((a, b) => a.name.localeCompare(b.name));
  const rename = (f, e) => {
    const name = e.target.value.trim();
    const taken = name && folderTaken(name, f);
    if (taken) toast(t('error.duplicate'), 'error');
    if (name && !taken && name !== f.name) change({ entity: 'folders', entity_id: f.id, fields: { name } });
    else e.target.value = f.name;
  };
  return h('section', {},
    h('h2', {}, t('recipes.folders')),
    folders.length > 0 && h('ul', { class: 'card rows' },
      folders.map((f) => h('li', { class: 'row', 'data-id': f.id },
        h('span', { class: 'glyph' }, icon('folder', 18)),
        h('span', { class: 'lines' },
          h('input', { class: 'name', value: f.name, autocomplete: 'off', enterkeyhint: 'done', 'aria-label': t('settings.name_of', { name: f.name }), onchange: (e) => rename(f, e) }),
          h('span', { class: 'sub' }, tn('recipes.source_recipes', count(f)))),
        bin(f.name, () => undoable(t('undo.deleted', { name: f.name }), { entity: 'folders', entity_id: f.id, delete: true }))))),
    h('button', {
      class: 'row dashed',
      onclick: async () => {
        const r = await askFolder();
        if (r.action === 'ok' && r.value) change({ entity: 'folders', entity_id: crypto.randomUUID(), fields: { name: r.value } });
      },
    }, icon('plus', 20), h('span', { class: 'name' }, t('recipes.new_folder'))),
    h('p', { class: 'hint' }, t('recipes.folders_hint')));
}

// sourcesSection lists the recipe sites whose recipes the household sees, to add one, read one again or remove it.
function sourcesSection() {
  const count = (id) => state.data.recipes.filter((r) => r.source_id === id).length;
  const name = (s) => s.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const ago = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const read = (s) => s.fetched_at && t('recipes.source_read', { when: ago.format(-Math.floor((Date.now() - new Date(s.fetched_at)) / 864e5), 'day') });
  // load reads a site's recipes, a new site's or a known one's again, and says how many it has.
  const load = async (request) => {
    toast(t('recipes.source_loading'));
    try {
      const { id } = await request();
      await sync();
      toast(tn('recipes.source_added', count(id)));
    } catch (e) {
      fail(e);
    }
  };
  return h('section', {},
    h('h2', {}, t('recipes.sources')),
    state.data.sources.length > 0 && h('ul', { class: 'card rows' }, state.data.sources.map((s) => h('li', { class: 'row' },
      h('span', { class: 'glyph' }, icon('globe', 18)),
      h('span', { class: 'lines' },
        h('span', { class: 'name source' }, name(s)),
        h('span', { class: 'sub' }, [tn('recipes.source_recipes', count(s.id)), read(s)].filter(Boolean).join(' · '))),
      h('button', {
        class: 'icon', 'aria-label': t('recipes.refresh_source'),
        onclick: () => load(async () => {
          await api('POST', path(`/sources/${s.id}/refresh`));
          return s;
        }),
      }, icon('refresh', 18)),
      h('button', {
        class: 'icon danger', 'aria-label': t('recipes.delete_source'),
        onclick: async () => {
          if (!await sure({ title: `${t('recipes.delete_source')}: ${name(s)}`, detail: tn('recipes.delete_source_confirm', count(s.id)) })) return;
          try {
            await api('DELETE', path(`/sources/${s.id}`));
            await sync();
          } catch (e) {
            fail(e);
          }
        },
      }, icon('trash', 18))))),
    h('button', {
      class: 'row dashed',
      onclick: async () => {
        const r = await ask({ title: t('recipes.add_source'), label: t('recipes.source_address'), placeholder: 'https://', ok: t('action.add') });
        if (r.action === 'ok' && r.value) load(() => api('POST', path('/sources'), { url: r.value }));
      },
    }, icon('plus', 20), h('span', { class: 'name' }, t('recipes.add_source'))),
    h('p', { class: 'hint' }, t('recipes.sources_hint')));
}

// avatar is a member as the first letter of their name in their colour.
const avatar = (m, cls = 'avatar who small') => h('span', { class: cls, ...colourOf(m.id), 'aria-hidden': 'true' }, m.name.slice(0, 1).toUpperCase());

// membersSection lists the household's members with their roles, and its guests. An admin taps a member to change
// their role or remove them, adds one, and invites guests for a stay; a member reads who to ask, and leaves.
function membersSection(admin) {
  if (!members) return h('p', { class: 'hint' }, t('members.offline'));
  const [own, guests] = [members.filter((m) => !m.stay), members.filter((m) => m.stay)];
  const admins = own.filter((m) => m.role === 'admin');
  const row = (m) => [
    avatar(m),
    h('span', { class: 'lines' }, h('span', { class: 'name-line' },
      h('span', { class: 'name' }, m.name), m.id === state.me.id && h('span', { class: 'tag' }, t('members.you')))),
    h('span', { class: m.role === 'admin' ? 'tag accent' : 'meta' }, t(m.stay ? 'role.guest' : `role.${m.role}`)),
  ];
  return h('section', { class: 'stack-l' },
    h('ul', { class: 'card rows' }, own.map((m) => h('li', {}, admin
      ? h('button', { class: 'row', onclick: () => memberSheet(m.id) }, row(m), icon('chevron', 16))
      : h('div', { class: 'row' }, row(m))))),
    admin
      ? h('button', { class: 'row dashed', onclick: addMemberSheet }, icon('plus', 20), h('span', { class: 'name' }, t('members.add')))
      : [h('p', { class: 'hint' }, t('members.ask_admins', { names: admins.map((m) => m.name).join(', ') })),
        // A guest's stay ends by itself.
        !state.me.guest && h('button', { class: 'pill danger', onclick: leave }, t('members.leave'))],
    admin && stays.length === 0 && [h('h2', {}, t('stays.title')),
      h('button', { class: 'row dashed', onclick: inviteSheet }, icon('plus', 20), h('span', { class: 'name' }, t('stays.invite_first'))),
      h('p', { class: 'hint' }, t('stays.empty_hint'))],
    admin
      ? stays.length > 0 && [stays.map(staySection), h('button', { class: 'row dashed', onclick: inviteSheet }, icon('plus', 20), h('span', { class: 'name' }, t('stays.invite')))]
      : guests.length > 0 && [h('h2', {}, t('stays.title')), h('ul', { class: 'card rows' }, guests.map((m) => h('li', {}, h('div', { class: 'row' }, row(m)))))]);
}

// staySection is a stay for an admin: its guests, each with a button that removes them, its link and the button that
// ends it.
function staySection(s) {
  const guests = members.filter((m) => m.stay === s.id);
  return h('section', { class: 'stay', 'data-id': `stay-${s.id}` },
    h('h2', {}, `${s.name} · ${t('stays.until', { day: day(s.last_day) })}`),
    guests.length > 0
      ? h('ul', { class: 'card rows' }, guests.map((m) => h('li', {}, h('div', { class: 'row' },
        avatar(m), h('span', { class: 'lines' }, h('span', { class: 'name' }, m.name)), h('span', { class: 'meta' }, t('role.guest')),
        h('button', {
          class: 'icon danger', 'aria-label': `${t('members.remove')}: ${m.name}`,
          onclick: async () => {
            if (await sure({ title: `${t('members.remove')}: ${m.name}`, ok: t('members.remove') })) changeStays(() => api('DELETE', path(`/members/${m.id}`)));
          },
        }, icon('close', 16))))))
      : h('p', { class: 'hint' }, t('stays.none')),
    h('div', { class: 'buttons' },
      h('button', { class: 'pill', onclick: () => linkSheet(s) }, t('stays.show_link')),
      h('button', {
        class: 'pill danger',
        onclick: async () => {
          if (await sure({ title: `${t('stays.end')}: ${s.name}`, detail: t('stays.end_detail'), ok: t('stays.end') })) changeStays(() => api('DELETE', path(`/stays/${s.id}`)));
        },
      }, t('stays.end'))));
}

// changeStays sends a change to the stays or their guests and shows what the household has then; the other phones
// get its members with their next sync.
async function changeStays(request) {
  try {
    await request();
    await loadMembers();
    sync();
  } catch (e) {
    fail(e);
  }
  render();
}

// inviteSheet asks what a stay is for and for its last day, a week from now unless changed, and goes on to its link.
function inviteSheet() {
  const error = h('p', { class: 'error', role: 'alert' });
  const week = new Date();
  week.setDate(week.getDate() + 7);
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const s = await api('POST', path('/stays'), { name: form.stay.value, last_day: form.last_day.value });
        await loadMembers();
        dialog.close();
        render();
        linkSheet(s);
      } catch (err) {
        error.textContent = reason(err);
      }
    },
  },
  h('h2', {}, t('stays.invite')),
  h('label', { class: 'field' }, t('stays.name'), h('input', { name: 'stay', required: true, maxlength: 60, autofocus: true })),
  // The Swedish date is the ISO one.
  h('label', { class: 'field' }, t('stays.last_day'), h('input', { name: 'last_day', type: 'date', required: true, min: today(), value: week.toLocaleDateString('sv') })),
  h('p', { class: 'hint' }, t('stays.invite_hint')),
  error,
  h('div', { class: 'buttons' },
    h('button', { type: 'button', onclick: () => dialog.close() }, t('action.cancel')),
    h('button', { class: 'primary' }, t('stays.create'))));
  const dialog = h('dialog', { class: 'sheet bottom' }, form);
  dialog.addEventListener('close', () => dialog.remove());
  openSheet(dialog);
}

// linkSheet shows a stay's link, to copy or to hand to the phone's share sheet; a browser without one copies it.
function linkSheet(s) {
  const url = `${location.origin}/join/${s.token}`;
  const copy = h('button', {
    type: 'button', class: 'round small', 'aria-label': t('stays.copy'),
    onclick: async () => {
      await navigator.clipboard.writeText(url);
      copy.replaceChildren(icon('check', 20));
    },
  }, icon('copy', 20));
  const share = () => (navigator.share ? navigator.share({ title: `${state.household.name}: ${s.name}`, url }).catch(() => {}) : copy.click());
  const dialog = h('dialog', { class: 'sheet bottom' },
    h('form', { method: 'dialog' },
      h('div', { class: 'lines' }, h('h2', {}, s.name), h('span', { class: 'sub' }, `${state.household.name} · ${t('stays.until', { day: day(s.last_day) })}`)),
      h('div', { class: 'link-field' }, h('input', { readonly: true, 'aria-label': t('stays.link'), value: url }), copy),
      h('p', { class: 'hint' }, t('stays.link_hint')),
      h('div', { class: 'buttons' },
        h('button', {}, t('action.done')),
        h('button', { type: 'button', class: 'primary', onclick: share }, icon('share', 20), t('stays.share')))));
  dialog.addEventListener('close', () => dialog.remove());
  openSheet(dialog);
}

// roleChoice offers the two roles, with what the chosen one may do below. fixed keeps the role as it is: the
// household's only admin stays one.
const roleChoice = (role, pick, fixed = false) => [
  h('div', { class: 'choice', role: 'radiogroup', 'aria-label': t('field.role') }, ['member', 'admin'].map((r) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(r === role), disabled: fixed && r !== role, onclick: () => pick(r),
  }, t(`role.${r}`)))),
  h('p', { class: 'hint' }, fixed ? t('error.last_admin') : t(`role.${role}_hint`)),
];

// memberSheet rises over the members with one of them, for an admin: their role, which is saved as it is chosen, and
// the red button that removes them, or with which the admin leaves.
function memberSheet(id) {
  const error = h('p', { class: 'error', role: 'alert' });
  const dialog = h('dialog', { class: 'sheet bottom' });
  const save = async (method, body) => {
    try {
      await api(method, path(`/members/${id}`), body);
      members = await api('GET', path('/members'));
      error.textContent = '';
    } catch (e) {
      error.textContent = reason(e);
    }
    draw();
    render();
  };
  const draw = () => {
    const m = members.find((x) => x.id === id);
    if (!m) return dialog.close();
    const only = m.role === 'admin' && members.filter((x) => x.role === 'admin').length === 1;
    dialog.replaceChildren(h('form', { method: 'dialog' },
      h('div', { class: 'sheet-head' },
        h('span', { class: 'name-line' }, avatar(m, 'avatar who'), h('h2', {}, m.name)),
        h('button', {
          type: 'button', class: 'round small danger', disabled: only, 'aria-label': `${t(m.id === state.me.id ? 'members.leave' : 'members.remove')}: ${m.name}`,
          onclick: async () => {
            if (m.id === state.me.id) {
              dialog.close();
              leave();
            } else if (await sure({ title: `${t('members.remove')}: ${m.name}`, ok: t('members.remove') })) save('DELETE');
          },
        }, icon('trash', 20))),
      roleChoice(m.role, (role) => role !== m.role && save('PUT', { role }), only),
      error,
      h('div', { class: 'buttons' }, h('button', { class: 'primary' }, t('action.done')))));
  };
  dialog.addEventListener('close', () => dialog.remove());
  draw();
  openSheet(dialog);
}

// addMemberSheet asks for a login's name or email and a role, and adds that login to the household. Why it was
// refused, such as a name no login has, shows in the sheet.
function addMemberSheet() {
  let role = 'member';
  const error = h('p', { class: 'error', role: 'alert' });
  const choice = h('div', { class: 'field' });
  const drawRole = () => choice.replaceChildren(...roleChoice(role, (r) => { role = r; drawRole(); }));
  drawRole();
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('POST', path('/members'), { login: form.login.value, role });
        members = await api('GET', path('/members'));
        dialog.close();
        render();
      } catch (err) {
        error.textContent = reason(err);
      }
    },
  },
  h('h2', {}, t('members.add')),
  h('label', { class: 'field' }, t('field.login_name'), h('input', { name: 'login', required: true, autocomplete: 'off', autocapitalize: 'none', autofocus: true })),
  choice,
  error,
  h('div', { class: 'buttons' },
    h('button', { type: 'button', onclick: () => dialog.close() }, t('action.cancel')),
    h('button', { class: 'primary' }, t('action.add'))));
  const dialog = h('dialog', { class: 'sheet bottom' }, form);
  dialog.addEventListener('close', () => dialog.remove());
  openSheet(dialog);
}

// leave takes the user out of the household, after a yes: the app then shows another of theirs, or none.
async function leave() {
  if (!await sure({ title: `${t('members.leave')}: ${state.household.name}`, detail: t('members.leave_detail'), ok: t('members.leave') })) return;
  try {
    await api('DELETE', path(`/members/${state.me.id}`));
    members = null;
    location.hash = '#/settings';
    await refreshMe();
  } catch (e) {
    fail(e);
  }
}

// swatches offer the app's accents and, last, the phone's colour picker for a colour of one's own. pick gets the
// choice; live gets the picker's colour while it is open.
function swatches(label, current, pick, live = () => {}) {
  const own = accents.includes(current) ? null : current;
  return h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': label },
    accents.map((name) => h('button', {
      type: 'button', class: 'swatch', 'data-swatch': name, role: 'radio', 'aria-label': t(`accent.${name}`), 'aria-checked': String(name === current),
      onclick: () => pick(name),
    }, icon('check', 18))),
    h('label', { class: own ? 'swatch own on' : 'swatch own', ...(own && swatchOf(own)) }, icon('check', 18), h('input', {
      type: 'color', 'aria-label': t('accent.own'), value: own ?? '#ffd60a',
      oninput: (e) => {
        e.target.parentElement.classList.add('on');
        e.target.parentElement.style.setProperty('--swatch', e.target.value);
        live(e.target.value);
      },
      onchange: (e) => pick(e.target.value),
    })));
}

// account is what goes with the user to every device, their language, colour, hand and password, and whether this
// device shows the app light or dark. The language and the look are each chosen from a row of small buttons.
function account() {
  const host = URL.canParse(state.me.account_url) && new URL(state.me.account_url).host;
  const theme = localStorage.getItem('theme') || 'system';
  const picker = (id, options) => h('div', { class: 'choice', role: 'radiogroup', 'aria-labelledby': id }, options.map(({ label, on, pick, ...attrs }) => h('button', {
    role: 'radio', 'aria-checked': String(on), onclick: pick, ...attrs,
  }, label)));
  const setLanguage = (language) => api('PUT', '/api/me', { language }).then(() => location.reload(), fail);
  return h('ul', { class: 'card rows' },
    // Single sign-on brings the name with every login, so only a local user or a guest changes theirs here.
    (state.me.local || state.me.guest) && h('li', { class: 'row-field' }, h('label', { for: 'own-name' }, t('field.name')),
      h('input', {
        id: 'own-name', class: 'name', value: state.me.name, required: true, maxlength: 40, autocomplete: 'off', enterkeyhint: 'done',
        onchange: async (e) => {
          const name = e.target.value.trim();
          if (!name || name === state.me.name) {
            e.target.value = state.me.name;
            return;
          }
          try {
            await api('PUT', '/api/me', { name });
            members = null;
            await refreshMe();
            sync();
            if (state.me.local) toast(t('settings.name_login', { name }));
          } catch (err) {
            e.target.value = state.me.name;
            fail(err);
          }
        },
      })),
    h('li', { class: 'row-field' }, h('span', { class: 'grow', id: 'language' }, t('field.language')),
      picker('language', [
        { label: t('language.auto'), 'aria-label': t('language.browser'), on: !state.me.language, pick: () => setLanguage('') },
        ...Object.entries(languages).map(([code, name]) => ({ label: code.toUpperCase(), 'aria-label': name, lang: code, on: code === state.me.language, pick: () => setLanguage(code) })),
      ])),
    h('li', { class: 'row-field' }, h('span', { class: 'grow', id: 'theme' }, t('field.theme')),
      picker('theme', [['light', 'sun'], ['dark', 'moon'], ['system', 'contrast']].map(([value, glyph]) => ({
        label: icon(glyph, 20), 'aria-label': t(`theme.${value}`), on: value === theme,
        pick: () => {
          localStorage.setItem('theme', value);
          dispatchEvent(new Event('themechange'));
          render();
        },
      })))),
    h('li', { class: 'colour' }, h('span', { class: 'lines' }, t('field.colour'), h('span', { class: 'sub' }, t('settings.colour_hint'))),
      // The household's phones get the colour with its members, this one with the next sync.
      swatches(t('field.colour'), state.me.colour || null, (colour) => api('PUT', '/api/me', { colour }).then(() => refreshMe()).then(sync, fail))),
    h('li', { class: 'row-field switch' }, h('label', { class: 'grow', for: 'hand' }, t('field.left_handed')),
      h('input', {
        id: 'hand', type: 'checkbox', role: 'switch', checked: !!state.me.left_handed,
        // A switch the server refused goes back to where it was.
        onchange: (e) => api('PUT', '/api/me', { left_handed: e.target.checked }).then(() => refreshMe(), (err) => { fail(err); render(); }),
      })),
    state.me.local && h('li', { class: 'row-field' }, h('button', { type: 'button', class: 'grow', onclick: passwordSheet }, t('password.title')), icon('chevron', 18)),
    // With single sign-on the password is the provider's, which changes it on a page of its own.
    host && h('li', { class: 'row-field' },
      h('a', { class: 'grow lines', href: state.me.account_url, target: '_blank', rel: 'noopener' },
        t('password.title'), h('span', { class: 'sub' }, t('settings.password_at', { host }))),
      icon('external', 18)));
}

// The shortest password the server takes, its minPassword.
const minPassword = 10;

// passwordSheet changes the user's own password, for their current one. The new one shows as typed on a tap, and
// says while it is typed whether it is long enough. The server signs the user's other sessions out.
function passwordSheet() {
  const error = h('p', { class: 'error', role: 'alert' });
  const length = h('p', { class: 'hint length' });
  const counted = () => {
    const n = input.value.length;
    length.classList.toggle('ok', n >= minPassword);
    length.replaceChildren(...(n >= minPassword ? [icon('check', 16)] : []), t('password.length', { n, min: minPassword }));
  };
  // The new password is typed twice, and the button waits until both are the same.
  const same = h('p', { class: 'hint length' });
  const compared = () => {
    const ok = repeat.value === input.value;
    same.hidden = !repeat.value;
    same.classList.toggle('ok', ok);
    same.classList.toggle('error', !ok);
    same.replaceChildren(...(ok ? [icon('check', 16)] : []), t(ok ? 'password.same' : 'password.differ'));
    submit.disabled = !ok;
  };
  const input = h('input', { id: 'new-password', name: 'password', type: 'password', required: true, minlength: minPassword, autocomplete: 'new-password', oninput: () => { counted(); compared(); } });
  const repeat = h('input', { name: 'repeat', type: 'password', required: true, autocomplete: 'new-password', oninput: compared });
  const submit = h('button', { class: 'primary' }, t('password.change'));
  const reveal = h('button', {
    type: 'button', class: 'icon', 'aria-label': t('password.show'), 'aria-pressed': 'false',
    onclick: () => {
      input.type = repeat.type = input.type === 'password' ? 'text' : 'password';
      reveal.setAttribute('aria-pressed', String(input.type === 'text'));
    },
  }, icon('eye', 22));
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('PUT', '/api/me/password', { current: form.current.value, password: input.value });
        dialog.close();
        toast(t('password.changed'));
      } catch (err) {
        error.textContent = reason(err);
      }
    },
  },
  h('h2', {}, t('password.title')),
  h('label', { class: 'field' }, t('field.password_current'), h('input', { name: 'current', type: 'password', required: true, autocomplete: 'current-password', autofocus: true })),
  h('div', { class: 'field' }, h('label', { for: 'new-password' }, t('field.password_new')), h('span', { class: 'reveal' }, input, reveal)),
  length,
  h('label', { class: 'field' }, t('field.password_repeat'), repeat),
  same,
  h('p', { class: 'hint' }, t('password.hint')),
  error,
  h('div', { class: 'buttons' },
    h('button', { type: 'button', onclick: () => dialog.close() }, t('action.cancel')),
    submit));
  counted();
  compared();
  const dialog = h('dialog', { class: 'sheet bottom' }, form);
  dialog.addEventListener('close', () => dialog.remove());
  openSheet(dialog);
}

// forget drops what the phone keeps before signing out, so the next person to sign in on it sees none of it. Changes
// not sent yet would be lost: that takes a yes.
async function forget(e) {
  e.preventDefault();
  if (state.queue.length && !await sure({ title: t('nav.logout'), detail: tn('settings.logout_unsent', state.queue.length), ok: t('nav.logout') })) return;
  await new Promise((resolve) => {
    const r = indexedDB.deleteDatabase('ration');
    r.onsuccess = r.onerror = r.onblocked = resolve;
  });
  localStorage.clear();
  e.target.submit();
}

// setHousehold hides a household from the user's list or archives it for every member, or brings it back.
async function setHousehold(x, field, on) {
  try {
    await api('PUT', `/api/households/${x.id}/${field}`, { [field]: on });
    members = null;
    await refreshMe();
  } catch (e) {
    fail(e);
  }
}

// detailsSheet changes the household's name and time zone, for its admins. Its currency stays: prices compare in it.
function detailsSheet() {
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('PUT', path('/details'), Object.fromEntries(new FormData(form)));
        dialog.close();
        await refreshMe();
      } catch (err) {
        error.textContent = reason(err);
      }
    },
  },
  h('h2', {}, t('households.edit')),
  h('label', { class: 'field' }, t('field.name'), h('input', { name: 'name', value: state.household.name, required: true, autocomplete: 'off' })),
  h('label', { class: 'field' }, t('field.time_zone'),
    h('select', { name: 'time_zone' }, Intl.supportedValuesOf('timeZone').concat(state.household.time_zone).filter((z, i, all) => all.indexOf(z) === i).sort()
      .map((z) => h('option', { value: z, selected: z === state.household.time_zone }, z)))),
  error,
  h('div', { class: 'buttons' },
    h('button', { type: 'button', onclick: () => dialog.close() }, t('action.cancel')),
    h('button', { class: 'primary' }, t('action.save'))));
  const dialog = h('dialog', { class: 'sheet bottom' }, form);
  dialog.addEventListener('close', () => dialog.remove());
  openSheet(dialog);
}

// newHousehold asks for a household's name, accent, currency and time zone, creates it with the user as its admin
// and shows it; done follows. The accent starts as the first one no other household of the user has.
function newHousehold(done) {
  const field = (name, label, attrs = {}) => h('label', { class: 'field' }, label, h('input', { name, required: true, autocomplete: 'off', ...attrs }));
  const error = h('p', { class: 'error', role: 'alert' });
  let accent = accents.find((a) => !state.me.households.some((x) => x.accent === a)) ?? accents[0];
  const look = h('div', { class: 'field' });
  const drawLook = () => {
    const taken = state.me.households.find((x) => x.accent === accent);
    look.replaceChildren(t('field.accent'), swatches(t('field.accent'), accent, (chosen) => { accent = chosen; drawLook(); }),
      h('span', { class: 'hint' }, taken ? t('households.accent_taken', { name: taken.name }) : ''));
  };
  drawLook();
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const { id } = await api('POST', '/api/households', { ...Object.fromEntries(new FormData(form)), accent });
        dialog.close();
        members = null;
        await refreshMe(id);
        done();
      } catch (err) {
        error.textContent = reason(err);
      }
    },
  },
  h('h2', {}, t('households.new')),
  field('name', t('field.name'), { autofocus: true }),
  look,
  h('div', { class: 'pair' },
    field('currency', t('field.currency'), { value: state.household?.currency ?? 'CHF', maxlength: 3, pattern: '[A-Za-z]{3}', autocapitalize: 'characters' }),
    field('time_zone', t('field.time_zone'), { value: Intl.DateTimeFormat().resolvedOptions().timeZone })),
  error,
  h('div', { class: 'buttons' },
    h('button', { type: 'button', onclick: () => dialog.close() }, t('action.cancel')),
    h('button', { class: 'primary' }, t('households.add_switch'))));
  const dialog = h('dialog', { class: 'sheet bottom' }, form);
  dialog.addEventListener('close', () => dialog.remove());
  openSheet(dialog);
}

// The household whose row shows Hide and Archive, and whether those hidden or archived show, kept while the list is
// drawn again.
let more = null;
let awayOpen = false;

// householdList is the households the user is in, each in its colour: the one the app shows and the others to switch
// to, each to hide or archive, a new one to create, and those hidden or archived to bring back. chosen follows a
// switch; redraw draws the list again.
function householdList(chosen, redraw) {
  const away = state.me.households.filter((x) => x.hidden || x.archived);
  const set = async (x, field, on) => {
    await setHousehold(x, field, on);
    redraw();
  };
  const settle = async (x, field, key) => await sure({ title: `${t(`households.${key}`)}: ${x.name}`, detail: t(`households.${key}_detail`), ok: t(`households.${key}`) })
    && set(x, field, true);
  return [
    h('ul', { class: 'cards' }, listed(state.me.households).map((x) => {
      const current = x.id === state.household?.id;
      return h('li', { class: 'card', 'data-id': x.id, 'aria-current': current ? 'true' : null, ...swatchOf(x.accent) },
        h('div', { class: 'split' },
          h('button', {
            class: 'row',
            onclick: async () => {
              if (!current) await chooseHousehold(x);
              members = null;
              chosen();
            },
          },
          h('span', { class: 'dot' }),
          h('span', { class: 'lines' }, h('span', { class: 'name' }, x.name), h('span', { class: 'sub' }, householdSub(x)))),
          h('button', {
            class: 'icon', 'aria-label': t('households.more', { name: x.name }), 'aria-expanded': String(more === x.id),
            onclick: () => {
              more = more === x.id ? null : x.id;
              redraw();
            },
          }, icon('more', 20))),
        more === x.id && h('div', { class: 'more-actions' },
          h('button', { onclick: () => settle(x, 'hidden', 'hide') }, t('households.hide')),
          x.role === 'admin' && h('button', { class: 'danger', onclick: () => settle(x, 'archived', 'archive') }, t('households.archive'))));
    })),
    // A household of a guest's own would outlast their stay.
    !state.me.guest && h('button', { class: 'row dashed', onclick: () => newHousehold(chosen) }, icon('plus', 20), h('span', { class: 'name' }, t('households.new'))),
    away.length > 0 && h('details', { class: 'away', open: awayOpen, ontoggle: (e) => { awayOpen = e.target.open; } },
      h('summary', { class: 'link' }, `${t('households.away')} (${away.length})`),
      h('ul', { class: 'card rows' }, away.map((x) => h('li', { class: 'row-field' },
        h('span', { class: 'grow' }, x.name),
        h('span', { class: 'meta' }, t(x.archived ? 'households.archived' : 'households.hidden')),
        h('button', { class: 'pill', onclick: () => set(x, x.archived ? 'archived' : 'hidden', false) },
          t(x.archived ? 'households.restore' : 'households.show')))))),
  ];
}

// householdsSheet rises over the settings with the user's households. A switch closes it and leaves the settings
// open, now the other household's; so does a tap beside it.
function householdsSheet() {
  more = null;
  awayOpen = false;
  // A handler that returns false would keep a tap from doing what it does, such as unfolding the hidden households.
  const dialog = h('dialog', { class: 'sheet bottom households' });
  const close = () => {
    dialog.close();
    render();
  };
  // Without a household left to show, the app shows the households' own screen.
  const draw = () => (state.household ? dialog.replaceChildren(h('div', { class: 'sheet-body' }, h('h2', {}, t('households.title')), householdList(close, draw))) : dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  draw();
  openSheet(dialog);
}

// The households on a screen of their own: what the app shows to a user without one, and where the household's name
// on top of the main screens leads.
export function householdsScreen() {
  const toList = () => {
    location.hash = '#/';
    render();
  };
  return h('div', { class: 'screen households' },
    h('div', { class: 'topbar' },
      state.household ? h('a', { class: 'pill back', href: '#/settings' }, icon('back', 22), t('settings.title')) : [h('span'), logout()]),
    h('h1', {}, t('households.title')),
    !state.household && h('p', { class: 'hint' }, t('household.none')),
    householdList(toList, render),
    state.household && !state.me.guest && h('p', { class: 'hint' }, t('households.hint')),
    state.me.admin && h('a', { class: 'pill', href: '/instance' }, t('instance.title'), icon('chevron', 18)));
}
