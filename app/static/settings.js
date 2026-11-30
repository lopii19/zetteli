// The household: its stores and the order of their aisles, its categories and members, and the user's own settings.

import { categoryOrder } from './model.js';
import { api, ask, fail, h, icon, languages, sortable, t } from './ui.js';
import { change, chooseHousehold, load, path, render, setView, state } from './state.js';

export async function settingsScreen() {
  const admin = state.household.role === 'admin';
  const members = await api('GET', path('/members'));
  return h('div', { class: 'screen settings' },
    h('div', { class: 'topbar' },
      h('a', { class: 'pill back', href: '#/' }, icon('back', 22), t('list.title')),
      state.me.households.length > 1 && h('select', {
        class: 'pill', 'aria-label': t('household.switch'),
        onchange: async (e) => {
          chooseHousehold(state.me.households.find((x) => String(x.id) === e.target.value));
          await load();
          render();
        },
      }, state.me.households.map((x) => h('option', { value: x.id, selected: x.id === state.household.id }, x.name)))),
    h('h1', {}, state.household.name),
    stores(admin),
    membersSection(members, admin),
    account());
}

function stores(admin) {
  // The store the list shows: settings show its aisles, and choosing another here shows that one on the list too.
  const store = state.data.stores.find((s) => s.id === state.view) ?? null;
  const byID = new Map(state.data.categories.map((c) => [c.id, c]));
  const order = categoryOrder(state.data.categories, store).map((id) => byID.get(id));
  const saveOrder = (ids) => change('PUT', store ? `/stores/${store.id}/order` : '/categories/order', { ids }).catch(fail);
  const move = (i, d) => {
    const ids = order.map((c) => c.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    saveOrder(ids);
  };
  const list = h('ol', { class: 'card order' }, order.map((c, i) => h('li', { 'data-id': c.id },
    admin && h('span', { class: 'handle', 'aria-hidden': 'true' }, icon('grip', 18)),
    h('span', { class: 'pos' }, i + 1),
    admin && !store
      ? h('button', { class: 'name link-row', onclick: () => editCategory(c) }, c.name)
      : h('span', { class: 'name' }, c.name),
    admin && h('button', { class: 'icon', disabled: i === 0, 'aria-label': t('settings.up', { name: c.name }), onclick: () => move(i, -1) }, icon('up', 18)),
    admin && h('button', { class: 'icon', disabled: i === order.length - 1, 'aria-label': t('settings.down', { name: c.name }), onclick: () => move(i, 1) }, icon('down', 18)))));
  if (admin) sortable(list, saveOrder);

  return h('section', { class: 'stack-l' },
    h('h2', {}, t('settings.stores')),
    h('div', { class: 'chips wrap', role: 'group', 'aria-label': t('settings.stores') },
      [{ id: '', name: t('list.all') }, ...state.data.stores].map((s) => h('button', {
        class: 'chip', 'aria-pressed': String(s.id === (store?.id ?? '')), onclick: () => { setView(s.id); render(); },
      }, s.name)),
      admin && h('button', {
        class: 'chip dashed', 'aria-label': t('settings.add_store'),
        onclick: async () => {
          const r = await ask({ title: t('settings.add_store'), placeholder: t('settings.store_placeholder'), ok: t('action.add') });
          if (r.action !== 'ok' || !r.value) return;
          try {
            const { id } = await change('POST', '/stores', { name: r.value });
            setView(id);
            render();
          } catch (e) {
            fail(e);
          }
        },
      }, icon('plus', 18))),
    h('div', { class: 'section-head' },
      h('h2', {}, store ? t('settings.aisles', { store: store.name }) : t('settings.default_order')),
      admin && h('span', { class: 'hint' }, t('settings.drag'))),
    list,
    h('p', { class: 'hint' }, t(store ? 'settings.aisles_hint' : 'settings.default_order_hint')),
    admin && !store && h('button', {
      class: 'pill',
      onclick: async () => {
        const r = await ask({ title: t('settings.add_category'), ok: t('action.add') });
        if (r.action === 'ok' && r.value) change('POST', '/categories', { name: r.value }).catch(fail);
      },
    }, icon('plus', 18), t('settings.add_category')),
    admin && store && h('div', { class: 'buttons' },
      h('button', {
        class: 'pill',
        onclick: async () => {
          const r = await ask({ title: t('settings.rename_store'), value: store.name, del: t('action.delete') });
          if (r.action === 'ok' && r.value) change('PUT', `/stores/${store.id}`, { name: r.value }).catch(fail);
          if (r.action === 'delete' && confirm(t('settings.delete_store', { name: store.name }))) {
            change('DELETE', `/stores/${store.id}`).catch(fail);
          }
        },
      }, t('settings.rename_store'))));
}

async function editCategory(c) {
  const r = await ask({ title: t('settings.rename_category'), value: c.name, del: t('action.delete') });
  if (r.action === 'ok' && r.value) change('PUT', `/categories/${c.id}`, { name: r.value }).catch(fail);
  if (r.action === 'delete') change('DELETE', `/categories/${c.id}`).catch(fail);
}

function membersSection(members, admin) {
  const save = (method, url, body) => api(method, path(url), body).then(render, fail);
  const roleSelect = (attrs, role) => h('select', attrs,
    ['member', 'admin'].map((r) => h('option', { value: r, selected: r === role }, t(`role.${r}`))));
  const login = h('input', { name: 'login', required: true, autocomplete: 'off', placeholder: t('field.login_name'), 'aria-label': t('field.login_name') });
  const role = roleSelect({ 'aria-label': t('field.role') }, 'member');
  return h('section', {},
    h('h2', {}, t('members.title')),
    h('ul', { class: 'card rows' }, members.map((m) => h('li', { class: 'row-field' },
      h('span', { class: 'grow' }, m.name),
      admin
        ? [roleSelect({ 'aria-label': `${t('field.role')}: ${m.name}`, onchange: (e) => save('PUT', `/members/${m.id}`, { role: e.target.value }) }, m.role),
          h('button', {
            class: 'icon danger', 'aria-label': `${t('members.remove')}: ${m.name}`,
            onclick: () => confirm(`${t('members.remove')}: ${m.name}?`) && save('DELETE', `/members/${m.id}`),
          }, icon('trash', 18))]
        : h('span', { class: 'meta' }, t(`role.${m.role}`))))),
    admin && h('form', {
      class: 'inline',
      onsubmit: (e) => {
        e.preventDefault();
        save('POST', '/members', { login: login.value, role: role.value });
      },
    }, login, role, h('button', { class: 'primary' }, t('action.add'))));
}

function account() {
  return h('section', {},
    h('h2', {}, state.me.name),
    h('ul', { class: 'card rows' },
      h('li', { class: 'row-field' }, h('label', { class: 'grow', for: 'language' }, t('field.language')),
        h('select', {
          id: 'language',
          onchange: (e) => api('PUT', '/api/me', { language: e.target.value }).then(() => location.reload(), fail),
        },
        h('option', { value: '', selected: !state.me.language }, t('language.browser')),
        Object.entries(languages).map(([code, name]) => h('option', { value: code, lang: code, selected: code === state.me.language }, name)))),
      state.me.admin && h('li', { class: 'row-field' }, h('a', { class: 'grow', href: '/instance' }, t('instance.title')), icon('chevron', 18)),
      state.me.local && h('li', { class: 'row-field' }, h('a', { class: 'grow', href: '/password' }, t('password.title')), icon('chevron', 18)),
      h('li', { class: 'row-field' }, h('form', { class: 'grow', method: 'post', action: '/logout' }, h('button', { class: 'link' }, t('nav.logout'))))));
}
