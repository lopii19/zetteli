// Building blocks of every screen: elements, icons, translations, requests and dialogs.

export const languages = { de: 'Deutsch', en: 'English' };

let strings = {};
export let lang = 'de';

export async function loadStrings(language) {
  lang = language;
  document.documentElement.lang = lang;
  strings = await (await fetch(`/static/i18n/${lang}.json`)).json();
}

// t translates a key, filling in {name} from vars.
export function t(key, vars = {}) {
  return (strings[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

// tn translates a key with a count: key_one for one, key for any other number.
export function tn(key, n, vars = {}) {
  return t(n === 1 && strings[`${key}_one`] ? `${key}_one` : key, { n, ...vars });
}

export class APIError extends Error {}

// api sends a request to the server. A session that ended is error.signed_out, also when a proxy in front of the
// app sends the request to its sign-in page; no connection is a TypeError.
export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    redirect: 'manual',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 || res.type === 'opaqueredirect') {
    throw new APIError('error.signed_out');
  }
  if (!res.ok) {
    throw new APIError((await res.json().catch(() => ({}))).error ?? 'error.server');
  }
  return res.status === 204 ? null : res.json();
}

// h builds an element: attributes starting with "on" are listeners, children are nodes, text or lists of them.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

const paths = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  grip: '<path d="M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01"/>',
  chevron: '<path d="M9 5l7 7-7 7"/>',
};

export function icon(name, size = 24) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': name === 'grip' ? 3 : 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) svg.setAttribute(k, v);
  svg.innerHTML = paths[name];
  return svg;
}

export function formatAmount(amount, unit) {
  if (amount == null) return '';
  const n = new Intl.NumberFormat(lang, { maximumFractionDigits: 3 }).format(amount);
  return unit ? `${n} ${t(`unit.${unit}`)}` : n;
}

// ask shows a dialog with a text field and resolves to {action, value}: "ok", "delete" or "cancel".
export function ask({ title, value = '', placeholder = '', ok = t('action.save'), del }) {
  return new Promise((resolve) => {
    const input = h('input', { value, placeholder, required: true, autocomplete: 'off', 'aria-label': title });
    const dialog = h('dialog', { class: 'sheet' },
      h('form', { method: 'dialog' },
        h('h2', {}, title),
        input,
        h('div', { class: 'buttons' },
          del && h('button', { value: 'delete', class: 'danger', formnovalidate: true }, del),
          h('span', { class: 'grow' }),
          h('button', { value: 'cancel', formnovalidate: true }, t('action.cancel')),
          h('button', { value: 'ok', class: 'primary' }, ok))));
    dialog.addEventListener('close', () => {
      resolve({ action: dialog.returnValue || 'cancel', value: input.value.trim() });
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    input.select();
  });
}

let toastTimer;

// toast shows a short message at the bottom for a few seconds.
export function toast(text, kind = 'done') {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, kind === 'done' && icon('check', 20), h('span', {}, text));
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3500);
}

// fail shows why a change was refused.
export function fail(e) {
  toast(e instanceof APIError ? t(e.message) : t('error.network'), 'error');
}

// sortable lets the rows of list be dragged by their handle; onEnd gets the new order of the rows' data-id. Moves
// are followed on the window: moving the row in the page would end a pointer capture on its handle.
export function sortable(list, onEnd) {
  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.handle');
    if (!handle) return;
    const row = handle.closest('li');
    const before = [...list.children].map((li) => li.dataset.id).join();
    e.preventDefault();
    row.classList.add('dragging');
    const move = (ev) => {
      const over = [...list.children].find((li) => {
        const r = li.getBoundingClientRect();
        return li !== row && ev.clientY > r.top && ev.clientY < r.bottom;
      });
      if (!over) return;
      const r = over.getBoundingClientRect();
      list.insertBefore(row, ev.clientY < r.top + r.height / 2 ? over : over.nextSibling);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      row.classList.remove('dragging');
      const ids = [...list.children].map((li) => li.dataset.id);
      if (ids.join() !== before) onEnd(ids);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });
}
