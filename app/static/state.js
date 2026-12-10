// The household on this phone: the copy the server last sent, and the changes it has not confirmed yet. The screens
// show the copy with the changes applied, so the app works the same without a connection. Changes go to the server
// as soon as it can be reached; a stream of events says when another phone changed something.

import * as db from './db.js';
import { apply, merge, translateCategories, withoutPrices } from './model.js';
import { api, APIError, lang, swatchOf, t, toast } from './ui.js';

export const state = {
  me: null,
  household: null,
  // What the screens show: server with queue applied.
  data: null,
  view: '',
  server: null,
  seq: null,
  // When the household was created: a copy of one created anew, after the database was seeded again, is replaced whole.
  created: null,
  queue: [],
  live: false,
  online: true,
  signedOut: false,
  // The address the screen shown was opened from.
  from: null,
  // When the phone last reached the server, and what the last exchange did, which the status line shows for a while.
  synced: null,
  recent: null,
};

// How long the status line shows what the last exchange did.
export const RECENT_MS = 15_000;

let renderScreen = () => {};
export const onRender = (fn) => { renderScreen = fn; };
export const render = () => renderScreen();

export const path = (p) => `/api/households/${state.household.id}${p}`;
const key = () => `household:${state.household.id}`;

function show() {
  state.data = withoutPrices(translateCategories(apply(state.server, state.queue), lang), state.household);
}

const keep = () => db.save(key(), { server: state.server, seq: state.seq, created: state.created, queue: state.queue, synced: state.synced });

export async function chooseHousehold(household) {
  state.household = household;
  localStorage.setItem('household', household?.id ?? '');
  state.view = localStorage.getItem(`view:${household?.id}`) ?? '';
  events?.close();
  applyLook();
  if (!household) return;
  const kept = await db.load(key());
  Object.assign(state, {
    server: kept?.server ?? null, seq: kept?.seq ?? null, created: kept?.created ?? null, queue: kept?.queue ?? [], synced: kept?.synced ?? null, recent: null,
  });
  show();
  listen();
  sync();
}

// listed are the households the user's list shows: neither hidden by them nor archived.
export const listed = (households = []) => households.filter((x) => !x.hidden && !x.archived);

// refreshMe fetches the user and their households again and shows the one chosen, if listed, else the one shown, if
// still listed, else the first.
export async function refreshMe(chosen = state.household?.id) {
  state.me = await api('GET', '/api/me');
  await db.save('me', state.me);
  const shown = listed(state.me.households);
  const next = shown.find((x) => x.id === chosen) ?? shown.find((x) => x.id === state.household?.id) ?? shown[0] ?? null;
  if (next?.id === state.household?.id) {
    state.household = next;
    // Whether it follows prices may have changed.
    if (next) show();
  } else await chooseHousehold(next);
  applyLook();
  render();
}

// applyLook hands the household's accent and the user's hand to theme.js, which keeps them on the phone so that the
// next start paints them before the server answers.
export function applyLook() {
  if (state.household?.accent) localStorage.setItem('accent', state.household.accent);
  if (state.me) localStorage.setItem('hand', state.me.left_handed ? 'left' : 'right');
  dispatchEvent(new Event('themechange'));
}

// colourOf marks an element with a member's colour: the one they chose, or one of four by their place among the
// household's members.
export function colourOf(id) {
  const i = state.data.members.findIndex((m) => m.id === id);
  const colour = state.data.members[i]?.colour;
  return colour ? swatchOf(colour) : { 'data-who': Math.max(i, 0) % 4 };
}

// store is the store of the view shown, or null for "All".
export function store() {
  return state.data.stores.find((s) => s.id === state.view) ?? null;
}

export function setView(id) {
  state.view = id;
  localStorage.setItem(`view:${state.household.id}`, id);
}

// change makes changes on this phone at once and queues them for the server. Each is {entity, entity_id, fields} or
// {entity, entity_id, delete: true}.
export function change(...changes) {
  return queue(changes);
}

function queue(changes, hold) {
  const at = Date.now();
  const ops = changes.map((c) => ({ id: crypto.randomUUID(), at, ...c, ...(hold && { hold: at + hold }) }));
  state.queue.push(...ops);
  show();
  render();
  keep();
  sync();
  return ops;
}

// How long a change that can be undone waits on the phone before it goes to the server.
const HOLD_MS = 5000;

// undoable makes changes as change does and offers to take them back in a toast that says text. Until then they wait on
// the phone, and so do the changes queued after them: taking them back only drops them from the queue.
export function undoable(text, ...changes) {
  toast(text, 'done', { label: t('action.undo'), run: held(HOLD_MS, ...changes).undo }, HOLD_MS);
}

// held makes changes as change does, which wait on the phone for ms, and so do the changes queued after them. Until
// then undo takes them back, by dropping them from the queue, and release sends them at once; waiting says whether
// they still can be taken back.
function held(ms, ...changes) {
  const ids = new Set(queue(changes, ms).map((o) => o.id));
  return {
    waiting: () => state.queue.some((o) => ids.has(o.id)),
    undo: () => {
      state.queue = state.queue.filter((o) => !ids.has(o.id));
      show();
      render();
      keep();
    },
    release: () => {
      for (const o of state.queue) if (ids.has(o.id)) delete o.hold;
      keep();
      sync();
    },
  };
}

// reached notes whether the last request reached the server, for the status line.
function reached(ok, e) {
  const was = [state.online, state.signedOut];
  state.online = ok || e instanceof APIError;
  state.signedOut = e?.message === 'error.signed_out';
  if (was[0] !== state.online || was[1] !== state.signedOut) render();
}

let running = null;
let queued = null;
let retry;

// sync sends the queued changes, then gets what changed on the server. Without a connection it tries again later.
// While one runs, a call waits for the next one, so that what is awaited includes everything up to the call.
export function sync() {
  if (running) {
    queued ??= running.then(() => {
      queued = null;
      return sync();
    });
    return queued;
  }
  running = run().finally(() => { running = null; });
  return running;
}

async function run() {
  clearTimeout(retry);
  try {
    const before = state.seq;
    let saved = 0;
    const held = state.queue.findIndex((o) => o.hold > Date.now());
    const ready = held < 0 ? state.queue.length : held;
    if (ready) {
      const sent = state.queue.slice(0, Math.min(ready, 200));
      const { refused } = await api('POST', path('/ops'), { ops: sent.map(({ hold, ...o }) => o) });
      state.queue = state.queue.slice(sent.length);
      if (refused.length) toast(t(refused[0].error), 'error');
      saved = sent.length - refused.length;
    }
    const pulled = await api('GET', path(state.seq == null ? '/changes' : `/changes?since=${state.seq}&created=${state.created}`));
    state.server = merge(state.server, pulled);
    state.seq = pulled.seq;
    state.created = pulled.created;
    state.synced = Date.now();
    if (saved || (before != null && pulled.seq !== before)) {
      state.recent = { key: saved ? 'status.saved' : 'status.updated', at: state.synced };
      setTimeout(render, RECENT_MS);
    }
    show();
    await keep();
    reached(true);
    render();
    if (state.queue[0]?.hold) retry = setTimeout(sync, state.queue[0].hold - Date.now());
  } catch (e) {
    // The household is no longer the user's, who was taken out of it or whose household was archived: the app goes on
    // with those they still have, instead of sending to it for ever.
    if (e.message === 'error.not_found') {
      const { name } = state.household;
      await refreshMe().then(() => toast(t('household.gone', { name }), 'error'), () => {});
      return;
    }
    reached(false, e);
    if (!state.signedOut) retry = setTimeout(sync, 10_000);
  }
}

let events;

// listen follows the household's event stream: each event carries its latest number, and a higher one than the
// phone's means there is something to get.
function listen() {
  events = new EventSource(path('/events'));
  events.onopen = () => { state.live = true; render(); };
  events.onerror = () => { state.live = false; render(); };
  events.onmessage = (e) => {
    if (state.seq == null || Number(e.data) !== state.seq) sync();
  };
}

// Back online or in front, the phone catches up at once, without waiting for the event stream's next try: a phone
// drops the stream of an app in the background.
function resume() {
  if (!state.household) return;
  if (events?.readyState !== EventSource.OPEN) {
    events?.close();
    listen();
  }
  sync();
}
addEventListener('online', resume);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && resume());
addEventListener('offline', () => reached(false));
