// The app renders in the browser from what it asks of /api. All text comes from /static/i18n/<language>.json.

const languages = { de: 'Deutsch', en: 'English' };
const root = document.getElementById('app');

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  if (res.status === 401) {
    location.href = '/login';
  }
  if (!res.ok) {
    throw new Error((await res.json().catch(() => ({}))).error ?? 'error.server');
  }
  return res.status === 204 ? null : res.json();
}

// h builds an element: attributes starting with "on" are listeners, children are nodes or text.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const me = await api('GET', '/api/me');
const lang = me.language || navigator.languages.map((l) => l.slice(0, 2)).find((l) => l in languages) || 'de';
document.documentElement.lang = lang;
const strings = await (await fetch(`/static/i18n/${lang}.json`)).json();
const t = (key) => strings[key] ?? key;

let household = me.households.find((x) => String(x.id) === localStorage.getItem('household')) ?? me.households[0];

async function render() {
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  // fail shows what went wrong with a change, as the server names it.
  const fail = (e) => {
    error.textContent = t(e.message);
    error.hidden = false;
  };
  root.replaceChildren(
    h('header', {},
      h('h1', {}, household?.name ?? t('app.title')),
      me.households.length > 1 && h('select', {
        'aria-label': t('household.switch'),
        onchange: (e) => {
          household = me.households.find((x) => String(x.id) === e.target.value);
          localStorage.setItem('household', household.id);
          render();
        },
      }, me.households.map((x) => h('option', { value: x.id, selected: x.id === household.id }, x.name)))),
    error,
    household ? await members(fail) : h('p', { class: 'hint' }, t('household.none')),
    account(fail));
}

async function members(fail) {
  const path = `/api/households/${household.id}/members`;
  const list = await api('GET', path);
  const admin = household.role === 'admin';
  const change = (method, url, body) => api(method, url, body).then(render, fail);
  const roleSelect = (attrs, role) => h('select', attrs,
    ['member', 'admin'].map((r) => h('option', { value: r, selected: r === role }, t(`role.${r}`))));
  const login = h('input', { name: 'login', required: true, autocomplete: 'off', placeholder: t('field.login_name'), 'aria-label': t('field.login_name') });
  const role = roleSelect({ 'aria-label': t('field.role') }, 'member');
  return h('section', {},
    h('h2', {}, t('members.title')),
    h('ul', { class: 'cards' }, list.map((m) => h('li', {},
      h('span', { class: 'grow' }, m.name),
      admin
        ? [roleSelect({ 'aria-label': `${t('field.role')}: ${m.name}`, onchange: (e) => change('PUT', `${path}/${m.id}`, { role: e.target.value }) }, m.role),
          h('button', {
            class: 'danger',
            onclick: () => confirm(`${t('members.remove')}: ${m.name}?`) && change('DELETE', `${path}/${m.id}`),
          }, t('members.remove'))]
        : h('span', { class: 'meta' }, t(`role.${m.role}`))))),
    admin && h('form', {
      class: 'row',
      onsubmit: (e) => {
        e.preventDefault();
        change('POST', path, { login: login.value, role: role.value });
      },
    }, login, role, h('button', { class: 'primary' }, t('action.add'))));
}

function account(fail) {
  return h('section', {},
    h('h2', {}, me.name),
    h('ul', { class: 'cards' },
      h('li', {}, h('label', { class: 'grow', for: 'language' }, t('field.language')),
        h('select', {
          id: 'language',
          onchange: (e) => api('PUT', '/api/me', { language: e.target.value }).then(() => location.reload(), fail),
        },
        h('option', { value: '', selected: !me.language }, t('language.browser')),
        Object.entries(languages).map(([code, name]) => h('option', { value: code, lang: code, selected: code === me.language }, name)))),
      me.admin && h('li', {}, h('a', { class: 'grow', href: '/instance' }, t('instance.title'))),
      me.local && h('li', {}, h('a', { class: 'grow', href: '/password' }, t('password.title'))),
      h('li', {}, h('form', { class: 'grow', method: 'post', action: '/logout' }, h('button', { class: 'link' }, t('nav.logout'))))));
}

render();
