// The settings: an overview, and a page for each part of the household and for the user's account.

import { categoryOrder, normalize } from './model.js';
import { api, APIError, ask, fail, h, icon, languages, money, nav, parseNumber, sortable, sure, t, tn, toast } from './ui.js';
import { change, chooseHousehold, listed, path, refreshMe, render, setView, state, sync, undoable } from './state.js';

// The members, fetched when settings open: they change seldom and only online.
let members = null;

export async function settingsScreen(arg, kept) {
  const admin = state.household.role === 'admin';
  if (!kept.asked || !members) members = await api('GET', path('/members')).catch(() => null);
  kept.asked = true;
  const [page, id] = arg.split('/');
  const store = page === 'stores' && state.data.stores.find((x) => x.id === id);
  const pages = {
    stores: () => (store ? [store.name, storePage(store, admin)] : [t('settings.stores_aisles'), storeList(admin)]),
    categories: () => [t('settings.categories'), categories(admin)],
    products: () => [t('products.title'), products()],
    recipes: () => [t('recipes.title'), recipeFolders(), admin && state.data.sources.length > 0 && sourcesSection()],
    members: () => [t('members.title'), membersSection(admin)],
    account: () => [state.me.name, account()],
  };
  if (!pages[page]) return overview();
  const [title, ...content] = pages[page]();
  const [back, backTitle] = store ? ['#/settings/stores', t('settings.stores_aisles')] : ['#/settings', t('settings.title')];
  return h('div', { class: 'screen settings' },
    h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: back }, icon('back', 22), backTitle)),
    h('h1', {}, title),
    content);
}

// overview leads to each part of the settings, with what it holds, and has what this phone alone keeps.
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
    h('a', { class: 'row card', href: '#/settings/account' },
      h('span', { class: 'avatar' }, state.me.name.slice(0, 1).toUpperCase()),
      h('span', { class: 'lines' },
        h('span', { class: 'name' }, state.me.name),
        h('span', { class: 'sub' }, [t(`role.${state.household.role}`), t('settings.account_sub')].join(' · '))),
      icon('chevron', 18)),
    h('section', {},
      h('h2', {}, t('settings.household')),
      h('ul', { class: 'card rows' },
        row('#/households', 'home', t('households.title'), state.household.name),
        row('#/settings/stores', 'store', t('settings.stores_aisles'), tn('settings.store_count', state.data.stores.length)),
        row('#/settings/categories', 'grid', t('settings.categories'),
          [tn('settings.category_count', state.data.categories.length), staples.length > 0 && t('settings.staples_named', { names: staples.join(', ') })].filter(Boolean).join(' · ')),
        row('#/settings/products', 'list', t('products.title'), tn('products.count', state.data.products.length)),
        row('#/settings/recipes', 'book', t('recipes.title'),
          [tn('settings.folder_count', state.data.folders.length), state.data.sources.length > 0 && tn('settings.source_count', state.data.sources.length)].filter(Boolean).join(' · ')),
        row('#/receipts', 'receipt', t('receipts.title'), review > 0 ? `${t('receipts.to_review')}: ${review}` : t('receipts.import_hint')),
        row('#/settings/members', 'users', t('members.title'), members?.map((m) => m.name).join(', ')),
        state.me.admin && row('/instance', 'server', t('instance.title'), t('settings.instance_sub')))),
    h('section', {},
      h('ul', { class: 'card rows' },
        h('li', { class: 'row-field' }, h('button', {
          class: 'grow link-row',
          onclick: async () => await sure({ title: `${t('households.hide')}: ${state.household.name}`, detail: t('households.hide_detail'), ok: t('households.hide') })
            && setHousehold(state.household, 'hidden', true),
        }, t('households.hide'))),
        state.household.role === 'admin' && h('li', { class: 'row-field' }, h('button', {
          class: 'grow link-row danger',
          onclick: async () => await sure({ title: `${t('households.archive')}: ${state.household.name}`, detail: t('households.archive_detail'), ok: t('households.archive') })
            && setHousehold(state.household, 'archived', true),
        }, t('households.archive'))))),
    h('section', {},
      h('h2', {}, t('settings.this_phone')),
      h('ul', { class: 'card rows' }, look())),
    h('form', { class: 'logout', method: 'post', action: '/logout', onsubmit: forget }, h('button', { class: 'link danger' }, t('nav.logout'))));
}

// categories are the household's categories in the order of the view "All", which its admins drag, rename, delete,
// add to and mark as usually at home.
function categories(admin) {
  const saveOrder = (ids) => change(...ids.map((id, i) => ({ entity: 'categories', entity_id: id, fields: { position: i + 1 } })));
  return h('section', { class: 'stack-l' },
    orderList(state.data.categories, admin, saveOrder,
      (c) => (admin ? h('button', { class: 'name link-row', onclick: () => editCategory(c) }, c.name) : h('span', { class: 'name' }, c.name)),
      (c) => h('button', {
        class: 'icon staple', 'aria-pressed': String(!!c.staple), disabled: !admin, 'aria-label': t('settings.staple_toggle', { name: c.name }),
        onclick: () => change({ entity: 'categories', entity_id: c.id, fields: { staple: !c.staple } }),
      }, icon('home', 18))),
    admin && h('button', {
      class: 'pill',
      onclick: async () => {
        const r = await ask({ title: t('settings.add_category'), ok: t('action.add') });
        const position = Math.max(0, ...state.data.categories.map((c) => c.position)) + 1;
        if (r.action === 'ok' && r.value) change({ entity: 'categories', entity_id: crypto.randomUUID(), fields: { name: r.value, position } });
      },
    }, icon('plus', 18), t('settings.add_category')),
    h('p', { class: 'hint' }, t('settings.categories_hint')));
}

// orderList is an order of categories, dragged by the handle or moved with the arrows by an admin. name draws a
// category's name and extra what follows it.
function orderList(order, admin, saveOrder, name = (c) => h('span', { class: 'name' }, c.name), extra = () => null) {
  const move = (i, d) => {
    const ids = order.map((c) => c.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    saveOrder(ids);
  };
  return h('ol', { class: 'card order', onpointerdown: admin && sortable(saveOrder) }, order.map((c, i) => h('li', { 'data-id': c.id },
    admin && h('span', { class: 'handle', 'aria-hidden': 'true' }, icon('grip', 18)),
    name(c),
    extra(c),
    admin && h('button', { class: 'icon', disabled: i === 0, 'aria-label': t('settings.up', { name: c.name }), onclick: () => move(i, -1) }, icon('up', 18)),
    admin && h('button', { class: 'icon', disabled: i === order.length - 1, 'aria-label': t('settings.down', { name: c.name }), onclick: () => move(i, 1) }, icon('down', 18)))));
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
    h('ul', { class: 'card rows', hidden: shown.length === 0 }, shown.map((p) => h('li', {}, h('a', { class: 'row', href: `#/product/${p.id}` },
      h('span', { class: 'lines' }, h('span', { class: 'name' }, p.name),
        h('span', { class: 'sub' }, [categoryNames.get(p.category_id), onList.has(p.id) && t('products.on_list')].filter(Boolean).join(' · '))),
      icon('chevron', 16))))),
    state.data.products.length === 0 && h('p', { class: 'hint' }, t('products.empty')),
  ];
}

// storeList leads to each store's page, with whether it has aisles of its own, its currency and its VAT refund.
function storeList(admin) {
  const sub = (x) => [t(x.category_order.length ? 'settings.own_aisles' : 'settings.default_aisles'), x.currency, x.vat_refund && t('settings.vat_refund')]
    .filter(Boolean).join(' · ');
  return [
    state.data.stores.length > 0 && h('ul', { class: 'card rows' }, state.data.stores.map((x) => h('li', {}, h('a', { class: 'row', href: `#/settings/stores/${x.id}` },
      h('span', { class: 'glyph' }, icon('store', 18)),
      h('span', { class: 'lines' }, h('span', { class: 'name' }, x.name), h('span', { class: 'sub' }, sub(x))),
      icon('chevron', 16))))),
    admin && h('button', {
      class: 'pill',
      onclick: async () => {
        const r = await ask({ title: t('settings.add_store'), placeholder: t('settings.store_placeholder'), ok: t('action.add') });
        if (r.action !== 'ok' || !r.value) return;
        const id = crypto.randomUUID();
        const position = Math.max(0, ...state.data.stores.map((x) => x.position)) + 1;
        change({ entity: 'stores', entity_id: id, fields: { name: r.value, position, category_order: [] } });
        location.hash = `#/settings/stores/${id}`;
      },
    }, icon('plus', 18), t('settings.add_store')),
  ];
}

// storePage is a store's aisles, in the order its admins drag them to, and its currency and VAT refund.
function storePage(store, admin) {
  const byID = new Map(state.data.categories.map((c) => [c.id, c]));
  const order = categoryOrder(state.data.categories, store).map((id) => byID.get(id));
  const saveOrder = (ids) => change({ entity: 'stores', entity_id: store.id, fields: { category_order: ids } });
  return [
    h('section', { class: 'stack-l' },
      h('div', { class: 'section-head' },
        h('h2', {}, t('settings.aisles', { store: store.name })),
        admin && h('span', { class: 'hint' }, t('settings.drag'))),
      orderList(order, admin, saveOrder),
      h('p', { class: 'hint' }, t('settings.aisles_hint'))),
    admin && storeSettings(store),
    admin && h('div', { class: 'buttons' },
      h('button', {
        class: 'pill',
        onclick: async () => {
          const r = await ask({ title: t('settings.rename_store'), value: store.name, del: t('action.delete') });
          if (r.action === 'ok' && r.value) change({ entity: 'stores', entity_id: store.id, fields: { name: r.value } });
          if (r.action !== 'delete') return;
          // The list leaves a store that is gone: items checked off there would name it.
          if (state.view === store.id) setView('');
          location.hash = '#/settings/stores';
          undoable(t('undo.deleted', { name: store.name }), { entity: 'stores', entity_id: store.id, delete: true });
        },
      }, t('settings.rename_store'))),
  ];
}

// storeSettings are a store's currency and VAT refund: a store abroad has its own currency, and where the VAT can be
// claimed back, prices compare without it.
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
  return h('section', {},
    h('h2', {}, t('settings.currency_vat')),
    h('div', { class: 'card rows' },
      h('div', { class: 'row-field' }, h('label', { for: 'currency' }, t('field.currency')),
        h('input', { id: 'currency', class: 'amount', maxlength: 3, autocapitalize: 'characters', value: store.currency ?? '', placeholder: household,
          onchange: (e) => {
            const value = e.target.value.trim().toUpperCase();
            save({ currency: value && value !== household ? value : null });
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
  return h('section', {},
    h('h2', {}, t('recipes.folders')),
    folders.length > 0 && h('ul', { class: 'card rows' }, folders.map((f) => h('li', { class: 'row-field' },
      h('button', { class: 'grow link-row', onclick: () => editFolder(f) }, f.name),
      h('span', { class: 'meta' }, tn('recipes.source_recipes', count(f)))))),
    h('button', {
      class: 'pill',
      onclick: async () => {
        const r = await ask({ title: t('recipes.new_folder'), placeholder: t('recipes.folder_placeholder'), ok: t('action.add') });
        if (r.action === 'ok' && r.value) change({ entity: 'folders', entity_id: crypto.randomUUID(), fields: { name: r.value } });
      },
    }, icon('plus', 18), t('recipes.new_folder')),
    h('p', { class: 'hint' }, t('recipes.folders_hint')));
}

async function editFolder(f) {
  const r = await ask({ title: t('recipes.edit_folder'), value: f.name, del: t('action.delete') });
  if (r.action === 'ok' && r.value) change({ entity: 'folders', entity_id: f.id, fields: { name: r.value } });
  if (r.action === 'delete') undoable(t('undo.deleted', { name: f.name }), { entity: 'folders', entity_id: f.id, delete: true });
}

// sourcesSection lists the recipe sites whose recipes the household sees, to read again or remove. They are added on
// the recipes screen.
function sourcesSection() {
  const count = (source) => state.data.recipes.filter((r) => r.source_id === source.id).length;
  const name = (s) => s.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return h('section', {},
    h('h2', {}, t('recipes.sources')),
    h('ul', { class: 'card rows' }, state.data.sources.map((s) => h('li', { class: 'row-field' },
      h('span', { class: 'grow source' }, name(s)),
      h('span', { class: 'meta' }, tn('recipes.source_recipes', count(s))),
      h('button', {
        class: 'icon', 'aria-label': t('recipes.refresh_source'),
        onclick: async () => {
          toast(t('recipes.source_loading'));
          try {
            await api('POST', path(`/sources/${s.id}/refresh`));
            await sync();
            toast(tn('recipes.source_added', count(s)));
          } catch (e) {
            fail(e);
          }
        },
      }, icon('refresh', 18)),
      h('button', {
        class: 'icon danger', 'aria-label': t('recipes.delete_source'),
        onclick: async () => {
          if (!await sure({ title: `${t('recipes.delete_source')}: ${name(s)}`, detail: tn('recipes.delete_source_confirm', count(s)) })) return;
          try {
            await api('DELETE', path(`/sources/${s.id}`));
            await sync();
          } catch (e) {
            fail(e);
          }
        },
      }, icon('trash', 18))))),
    h('p', { class: 'hint' }, t('recipes.sources_hint')));
}

async function editCategory(c) {
  const r = await ask({ title: t('settings.rename_category'), value: c.name, del: t('action.delete') });
  if (r.action === 'ok' && r.value) change({ entity: 'categories', entity_id: c.id, fields: { name: r.value } });
  // The server refuses a category with products, so the phone says so before.
  if (r.action === 'delete' && state.data.products.some((p) => p.category_id === c.id)) toast(t('error.in_use'), 'error');
  else if (r.action === 'delete') undoable(t('undo.deleted', { name: c.name }), { entity: 'categories', entity_id: c.id, delete: true });
}

function membersSection(admin) {
  if (!members) return h('section', {}, h('h2', {}, t('members.title')), h('p', { class: 'hint' }, t('members.offline')));
  const save = async (method, url, body) => {
    try {
      await api(method, path(url), body);
      members = await api('GET', path('/members'));
      render();
    } catch (e) {
      fail(e);
    }
  };
  const roleSelect = (attrs, role) => h('select', attrs,
    ['member', 'admin'].map((r) => h('option', { value: r, selected: r === role }, t(`role.${r}`))));
  return h('section', {},
    h('h2', {}, t('members.title')),
    h('ul', { class: 'card rows' }, members.map((m) => h('li', { class: 'row-field' },
      h('span', { class: 'grow' }, m.name),
      admin
        ? [roleSelect({ 'aria-label': `${t('field.role')}: ${m.name}`, onchange: (e) => save('PUT', `/members/${m.id}`, { role: e.target.value }) }, m.role),
          h('button', {
            class: 'icon danger', 'aria-label': `${t('members.remove')}: ${m.name}`,
            onclick: async () => await sure({ title: `${t('members.remove')}: ${m.name}`, ok: t('members.remove') }) && save('DELETE', `/members/${m.id}`),
          }, icon('trash', 18))]
        : h('span', { class: 'meta' }, t(`role.${m.role}`))))),
    admin && h('form', {
      class: 'inline',
      onsubmit: (e) => {
        e.preventDefault();
        save('POST', '/members', Object.fromEntries(new FormData(e.target)));
      },
    }, h('input', { name: 'login', required: true, autocomplete: 'off', placeholder: t('field.login_name'), 'aria-label': t('field.login_name') }),
    roleSelect({ name: 'role', 'aria-label': t('field.role') }, 'member'), h('button', { class: 'primary' }, t('action.add'))));
}

// The accents a phone can choose; app.css has their shades.
const accents = ['yellow', 'orange', 'blue', 'purple'];

// own is the colour this phone chose as its accent, if it is not one of the accents.
const own = () => (/^#[0-9a-f]{6}$/i.test(localStorage.getItem('accent')) ? localStorage.getItem('accent') : null);

// setLook keeps the phone's theme, accent or hand, which theme.js applies.
function setLook(key, value) {
  localStorage.setItem(key, value);
  dispatchEvent(new Event('themechange'));
}

function account() {
  return h('ul', { class: 'card rows' },
    h('li', { class: 'row-field' }, h('label', { class: 'grow', for: 'language' }, t('field.language')),
      h('select', {
        id: 'language',
        onchange: (e) => api('PUT', '/api/me', { language: e.target.value }).then(() => location.reload(), fail),
      },
      h('option', { value: '', selected: !state.me.language }, t('language.browser')),
      Object.entries(languages).map(([code, name]) => h('option', { value: code, lang: code, selected: code === state.me.language }, name)))),
    state.me.local && h('li', { class: 'row-field' }, h('a', { class: 'grow', href: '/password' }, t('password.title')), icon('chevron', 18)));
}

// look is what this phone shows: light or dark, its accent, and on which side the thumb finds its buttons.
function look() {
  return [
    h('li', { class: 'row-field' }, h('label', { class: 'grow', for: 'theme' }, t('field.theme')),
      h('select', { id: 'theme', onchange: (e) => setLook('theme', e.target.value) },
        ['system', 'light', 'dark'].map((v) => h('option', { value: v, selected: v === (localStorage.getItem('theme') || 'system') }, t(`theme.${v}`))))),
    h('li', { class: 'row-field' }, h('span', { class: 'grow', id: 'accent' }, t('field.accent')),
      h('div', { class: 'swatches', role: 'radiogroup', 'aria-labelledby': 'accent' }, accents.map((name) => h('button', {
        class: 'swatch', 'data-swatch': name, role: 'radio', 'aria-label': t(`accent.${name}`),
        // A phone set to an accent that is gone shows yellow, as app.css does.
        'aria-checked': String(!own() && name === (accents.includes(localStorage.getItem('accent')) ? localStorage.getItem('accent') : 'yellow')),
        onclick: () => { setLook('accent', name); render(); },
      }, icon('check', 18))),
      // While the picker is open the colour follows it; the row is drawn again only once it closes, which would close it.
      h('label', { class: own() ? 'swatch own on' : 'swatch own' }, icon('check', 18), h('input', {
        type: 'color', 'aria-label': t('accent.own'), value: own() ?? '#ffd60a',
        oninput: (e) => { setLook('accent', e.target.value); e.target.parentElement.classList.add('on'); },
        onchange: render,
      })))),
    h('li', { class: 'row-field switch' }, h('label', { class: 'grow', for: 'hand' }, t('field.left_handed')),
      h('input', { id: 'hand', type: 'checkbox', role: 'switch', checked: localStorage.getItem('hand') === 'left', onchange: (e) => setLook('hand', e.target.checked ? 'left' : 'right') })),
  ];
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

// newHousehold asks for a household's name, currency and time zone, creates it with the user as its admin and shows it.
function newHousehold() {
  const field = (name, label, attrs = {}) => h('label', { class: 'field' }, label, h('input', { name, required: true, autocomplete: 'off', ...attrs }));
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const { id } = await api('POST', '/api/households', Object.fromEntries(new FormData(form)));
        dialog.close();
        members = null;
        await refreshMe(id);
        location.hash = '#/';
      } catch (err) {
        error.textContent = err instanceof APIError ? t(err.message) : t('error.network');
      }
    },
  },
  h('h2', {}, t('households.new')),
  field('name', t('field.name'), { autofocus: true }),
  field('currency', t('field.currency'), { value: state.household?.currency ?? 'CHF', maxlength: 3, pattern: '[A-Za-z]{3}', autocapitalize: 'characters' }),
  field('time_zone', t('field.time_zone'), { value: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  error,
  h('div', { class: 'buttons' },
    h('span', { class: 'grow' }),
    h('button', { type: 'button', onclick: () => dialog.close() }, t('action.cancel')),
    h('button', { class: 'primary' }, t('action.add'))));
  const dialog = h('dialog', { class: 'sheet' }, form);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// The households the user is in: the one the app shows and the others to switch to, those hidden or archived to
// bring back, and a new one to create.
export function householdsScreen() {
  const away = state.me.households.filter((x) => x.hidden || x.archived);
  return h('div', { class: 'screen households' },
    state.household && h('div', { class: 'topbar' }, h('a', { class: 'pill back', href: '#/settings' }, icon('back', 22), t('settings.title'))),
    h('h1', {}, t('households.title')),
    !state.household && h('p', { class: 'hint' }, t('household.none')),
    h('ul', { class: 'cards' }, listed(state.me.households).map((x) => {
      const current = x.id === state.household?.id;
      return h('li', {}, h('button', {
        class: 'row card', 'aria-current': current ? 'true' : null,
        onclick: async () => {
          if (!current) await chooseHousehold(x);
          members = null;
          location.hash = '#/';
        },
      },
      h('span', { class: 'lines' }, h('span', { class: 'name' }, x.name), h('span', { class: 'sub' }, t(`role.${x.role}`))),
      icon(current ? 'check' : 'chevron', 20)));
    })),
    h('button', { class: 'pill', onclick: newHousehold }, icon('plus', 18), t('households.new')),
    state.household && h('p', { class: 'hint' }, t('households.hint')),
    away.length > 0 && h('section', {},
      h('h2', {}, t('households.away')),
      h('ul', { class: 'card rows' }, away.map((x) => h('li', { class: 'row-field' },
        h('span', { class: 'grow' }, x.name),
        h('span', { class: 'meta' }, t(x.archived ? 'households.archived' : 'households.hidden')),
        h('button', { class: 'pill', onclick: () => setHousehold(x, x.archived ? 'archived' : 'hidden', false) },
          t(x.archived ? 'households.restore' : 'households.show')))))),
    state.me.admin && h('a', { class: 'pill', href: '/instance' }, t('instance.title'), icon('chevron', 18)),
    !state.household && h('form', { method: 'post', action: '/logout', onsubmit: forget }, h('button', { class: 'pill' }, t('nav.logout'))));
}
