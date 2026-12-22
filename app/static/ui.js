// Building blocks of every screen: elements, icons, translations, requests and dialogs.

export const languages = { de: 'Deutsch', en: 'English', pt: 'Português' };

let strings = {};
export let lang = 'de';
// locale formats numbers and money: the browser's, where it speaks the app's language, as de-CH writes CHF 1'234.50.
export let locale = 'de-CH';

export async function loadStrings(language) {
  lang = language;
  locale = navigator.languages.find((l) => l.slice(0, 2) === lang) ?? (lang === 'de' ? 'de-CH' : lang);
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

// reason says why a request failed, for a sheet that shows it where it was asked.
export const reason = (e) => (e instanceof APIError ? t(e.message) : t('error.network'));

// The accents a household or a user can choose; app.css has their shades.
export const accents = ['yellow', 'orange', 'blue', 'purple'];

// swatchOf marks an element with an accent, one of the app's or a colour of one's own, for app.css to paint.
export const swatchOf = (accent) => (accents.includes(accent) ? { 'data-swatch': accent } : { style: `--swatch: ${accent}` });

// api sends a request to the server. A session that ended is error.signed_out; no connection is a TypeError.
export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    // The server answers within a minute or not at all: a connection that hangs must not hold up what comes after.
    signal: AbortSignal.timeout(60_000),
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    throw new APIError('error.signed_out');
  }
  if (!res.ok) {
    throw new APIError((await res.json().catch(() => ({}))).error ?? 'error.server');
  }
  return res.status === 204 ? null : res.json();
}

// h builds an element: attributes starting with "on" are its handlers, children are nodes, text or lists of them.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) (el.handlers ??= {})[k] = el[k] = v || null;
    else if (k === 'value') el.value = v;
    // Set through the style object: the content security policy refuses a style attribute.
    else if (k === 'style') el.style.cssText = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  // What a field is drawn with, for morph to tell what its user has typed since.
  if ('value' in el) el.drawn = el.value;
  return el;
}

const key = (node) => node.id || node.dataset?.id || '';

// morph makes the element shown look like next, the same screen built from newer data, and keeps what its user is in
// the middle of: the field being typed in, what is typed into a form's fields that are saved together, what is scrolled
// or folded open. A handler therefore reads the element
// from its event, never from the screen that built it: that one may never be shown. Children with an id or a
// data-id are matched by it, the others by their place and kind.
export function morph(shown, next) {
  if (shown.nodeName !== next.nodeName || key(shown) !== key(next) || (shown.nodeType === 1 && !(shown instanceof HTMLElement) && !shown.isEqualNode(next))) {
    shown.replaceWith(next);
    return;
  }
  if (shown.nodeType !== 1) {
    if (shown.data !== next.data) shown.data = next.data;
    return;
  }
  if (!(shown instanceof HTMLElement)) return;
  for (const { name } of [...shown.attributes]) if (!next.hasAttribute(name) && !(name === 'open' && shown.nodeName === 'DETAILS')) shown.removeAttribute(name);
  for (const { name, value } of next.attributes) {
    if (shown.getAttribute(name) === value) continue;
    if (name === 'style') shown.style.cssText = value;
    else shown.setAttribute(name, value);
  }
  for (const k of Object.keys({ ...shown.handlers, ...next.handlers })) shown[k] = next.handlers?.[k] ?? null;
  shown.handlers = next.handlers;
  const kids = [...next.childNodes];
  const keyed = new Map([...shown.children].filter(key).map((c) => [key(c), c]));
  const wanted = new Set(kids.map(key));
  kids.forEach((kid, i) => {
    let at = shown.childNodes[i] ?? null;
    // What stands before a child that stays, and is not needed later, goes: moving the child instead would take its focus.
    while (key(kid) && keyed.has(key(kid)) && at !== keyed.get(key(kid)) && !(key(at) && wanted.has(key(at)))) {
      at.remove();
      at = shown.childNodes[i];
    }
    // A child of another kind is put before the one that stands there, which a later child may be.
    const match = key(kid) ? keyed.get(key(kid)) : at && !key(at) && at.nodeName === kid.nodeName ? at : null;
    if (!match) {
      shown.insertBefore(kid, at);
      return;
    }
    if (match !== at) shown.insertBefore(match, at);
    morph(match, kid);
  });
  while (shown.childNodes.length > kids.length) shown.lastChild.remove();
  if ('checked' in shown) shown.checked = next.checked;
  if ('value' in shown) {
    // A field that saves on its own change is done with once its user leaves it; one without is not until its form is.
    const typed = shown.value !== shown.drawn && (shown === document.activeElement || !shown.handlers?.onchange);
    if (!typed && shown.value !== next.value) shown.value = next.value;
    shown.drawn = next.drawn;
  }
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
  arrowdown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  arrowright: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5M8 7h7"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  minus: '<path d="M5 12h14"/>',
  store: '<path d="M3 9l1-5h16l1 5M4 9v11h16V9M9 20v-6h6v6"/>',
  grid: '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>',
  users: '<path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 11a3 3 0 1 0 0-6M22 21a6 6 0 0 0-4-5.6"/>',
  server: '<path d="M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01"/>',
  fork: '<path d="M7 3v8a2 2 0 0 0 2 2v8M5 3v5M9 3v5M17 3c-2 2-2 6 0 8v10"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  note: '<path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5a3 3 0 0 0-3-1.5c-1.7 0-3 .9-3 2s1.3 2 3 2 3 .9 3 2-1.3 2-3 2a3 3 0 0 1-3-1.5M12 6v2M12 16v2"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  logout: '<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M15 8l4 4-4 4M19 12H9"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  contrast: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
};

export function icon(name, size = 24) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': name === 'grip' || name === 'more' ? 3 : 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) svg.setAttribute(k, v);
  svg.innerHTML = paths[name];
  return svg;
}

export function formatAmount(amount, unit) {
  if (amount == null) return '';
  const n = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(amount);
  return unit ? `${n} ${unitName(unit)}` : n;
}

// unitName is a unit as the screens write it: one of the app's in the user's language, one of the household's own by
// its name.
export const unitName = (unit) => strings[`unit.${unit}`] ?? unit;

export function money(amount, currency) {
  return new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(amount);
}

// perUnit is a unit price, such as 4.40/kg, in a currency the screen names elsewhere: for one of the unit.
export function perUnit(amount, per) {
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)}/${tn(`unit.${per}`, 1)}`;
}

// plain is a number as a field shows it: written as the language does, without the grouping parseNumber cannot read.
export const plain = (n) => (n == null ? '' : new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: false }).format(n));

// parseNumber reads a number as typed, with a decimal comma or point, or null for nothing or no number.
export function parseNumber(s) {
  const text = String(s).trim().replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : null;
}

// The sheets that are open, the screen's own and the dialogs over it, each have an entry in the browser's history, so
// that going back closes the one on top instead of leaving the screen under it. depth is how many entries there are,
// for the sheets of the address at.
let depth = 0;
let at;
let skipped = 0;
let settling;

function settle() {
  if (location.hash !== at) {
    // The screen is another one: its predecessor's sheets went with it, and their entries stay behind.
    depth = 0;
    at = location.hash;
  }
  const open = document.querySelectorAll('dialog[open], #app [role="dialog"]').length;
  for (; depth < open; depth += 1) history.pushState({ ...history.state, sheet: true }, '');
  if (depth > open) {
    // A sheet closed by itself takes its entry with it.
    skipped += 1;
    history.go(open - depth);
    depth = open;
  }
}

// sheetsChanged is called when a sheet may have opened or closed. It settles the history once the tap is done with:
// one that closes a sheet and opens a screen must find the history as it was.
export function sheetsChanged() {
  clearTimeout(settling);
  settling = setTimeout(settle);
}

// afterSheet runs fn once a sheet that closed has given up its entry in the history: what was asked in it may lead to
// another screen, which then takes the place of the screen and not of the sheet.
function afterSheet(fn) {
  clearTimeout(settling);
  settle();
  if (skipped) addEventListener('popstate', fn, { once: true });
  else fn();
}

addEventListener('popstate', (e) => {
  if (skipped) {
    skipped -= 1;
  } else if (depth) {
    depth -= 1;
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (!dialog) [...document.querySelectorAll('#app .backdrop')].at(-1)?.click();
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    sheetsChanged();
  } else if (e.state?.sheet) {
    // The entry of a sheet closed long ago, which a screen opened from the sheet left behind.
    history.back();
  }
});

// openSheet shows a dialog over the screen. Without a field of its own to focus, the dialog holds the focus itself: on
// its first button an iPhone would ring that one until the next tap.
export function openSheet(dialog) {
  dialog.tabIndex = -1;
  // A tap beside the sheet cancels it, as Escape does: through the cancel event, which a sheet may take over.
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  dialog.addEventListener('close', sheetsChanged);
  sheetsChanged();
  if (!dialog.querySelector('[autofocus]')) dialog.focus();
}

// sure asks before something is lost: a title such as "Löschen: Pasta", what follows from it, and the red button,
// which resolves it to true.
export function sure({ title, detail, ok = t('action.delete') }) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'sheet' },
      h('form', { method: 'dialog' },
        h('h2', {}, title),
        detail && h('p', { class: 'hint' }, detail),
        h('div', { class: 'buttons' },
          h('button', { value: 'cancel' }, t('action.cancel')),
          h('button', { value: 'ok', class: 'danger' }, ok))));
    dialog.addEventListener('close', () => {
      dialog.remove();
      afterSheet(() => resolve(dialog.returnValue === 'ok'));
    });
    openSheet(dialog);
  });
}

// ask shows a sheet from the bottom that asks for a name, and resolves to {action, value}: "ok" or "cancel". refuse
// says why a name cannot be had, or nothing.
export function ask({ title, label = t('field.name'), value = '', placeholder = '', ok = t('action.save'), refuse = () => '' }) {
  return new Promise((resolve) => {
    const input = h('input', { value, placeholder, required: true, autocomplete: 'off', oninput: () => input.setCustomValidity(refuse(input.value.trim())) });
    const dialog = h('dialog', { class: 'sheet bottom' },
      h('form', { method: 'dialog' },
        h('h2', {}, title),
        h('label', { class: 'field' }, label, input),
        h('div', { class: 'buttons' },
          // Not a submit button: Enter in the field takes the form's first one, which is the one that saves.
          h('button', { type: 'button', onclick: () => dialog.close('cancel') }, t('action.cancel')),
          h('button', { value: 'ok', class: 'primary' }, ok))));
    dialog.addEventListener('close', () => {
      dialog.remove();
      afterSheet(() => resolve({ action: dialog.returnValue || 'cancel', value: input.value.trim() }));
    });
    openSheet(dialog);
    input.select();
  });
}

// motion is how long something takes to move: no time for whoever asked their phone for less motion.
export const motion = (ms) => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms);

let toastTimer;
// What the toasts offered to take back and still can, each until its time: a toast that offers one more takes back all.
let undos = [];

// toast shows a short message at the top for a few seconds, or until it is tapped, with a button for action ({label, run})
// if given.
export function toast(text, kind = 'done', action = null, ms = 3500) {
  document.querySelector('.toast')?.remove();
  const open = () => undos.filter((u) => u.until > Date.now());
  if (action) undos = [...open(), { run: action.run, until: Date.now() + ms }];
  const undo = action && h('button', { class: 'undo', onclick: () => { el.remove(); open().forEach((u) => u.run()); undos = []; } });
  // The button says how many it takes back, and fewer once the time of one has run out.
  const label = () => {
    undos = open();
    undo.textContent = undos.length > 1 ? t('action.undo_all', { n: undos.length }) : action.label;
  };
  if (action) {
    label();
    for (const u of undos.slice(0, -1)) setTimeout(() => undo.isConnected && label(), u.until - Date.now());
  }
  const el = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status', onclick: () => el.remove() }, kind === 'done' && icon('check', 20), h('span', {}, text), undo);
  // A sheet that is a dialog lies over everything else on the page, so its toast is drawn in it, and stays when it goes.
  const sheet = [...document.querySelectorAll('dialog[open]')].at(-1);
  (sheet ?? document.body).append(el);
  sheet?.addEventListener('close', () => el.parentNode === sheet && document.body.append(el), { once: true });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.animate([{}, { opacity: 0, transform: 'translateY(-12px)' }], motion(200)).onfinish = () => el.remove(); }, ms);
}

// fail shows why a change was refused.
export function fail(e) {
  toast(reason(e), 'error');
}

// sortable is the pointerdown handler of a list whose rows are dragged by their handle; onEnd gets the new order of
// the rows' data-id. Moves are followed on the window: moving the row in the page would end a pointer capture on its
// handle.
export function sortable(onEnd) {
  return (e) => {
    const list = e.currentTarget;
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
  };
}

// nav is the bar on top of the main screens: the settings, and the sections with the list on the right, where the
// thumb is; below it the household the screen is of.
export function nav(current, household) {
  const tab = (name, href, label, glyph) => h('a', { href, 'aria-label': label, 'aria-current': current === name ? 'page' : null },
    current === name && h('span', { class: 'indicator' }), icon(glyph));
  return [
    h('div', { class: 'topbar' },
      h('a', { class: 'round', href: '#/settings', 'aria-label': t('settings.title'), 'aria-current': current === 'settings' ? 'page' : null }, icon('gear')),
      h('nav', { class: 'tabs', 'aria-label': t('nav.sections') },
        tab('recipes', '#/recipes', t('recipes.title'), 'book'),
        tab('plan', '#/plan', t('plan.title'), 'calendar'),
        tab('list', '#/', t('list.title'), 'list'))),
    // Who is in the household by a stay reads how long it has left here, on every screen.
    h('a', { class: 'household-name', href: '#/households' }, household.name, household.until && guestTag(household.until)),
  ];
}

// guestTag is how many days a guest's stay has after today, or, on its last day, that it is the last.
function guestTag(until) {
  const left = Math.round((new Date(until.slice(0, 10)) - new Date(today())) / 864e5);
  return left > 0
    ? h('span', { class: 'tag accent' }, tn('stays.guest_days_left', left))
    : h('span', { class: 'tag last' }, t('stays.guest_last_day'));
}

// day is a date as the plan shows it, "Fr 4. Dez.".
export function day(iso) {
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
}

// today is the date on the phone, as ISO.
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
