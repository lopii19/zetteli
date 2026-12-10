// The household on this phone: the copy the server last sent, and the changes it has not confirmed yet. The screens
// show the copy with the changes applied, so the app works the same without a connection. Changes go to the server
// as soon as it can be reached; a stream of events says when another phone changed something.

import * as db from './db.js';
import { apply, merge, sendable, translateCategories, withoutPrices } from './model.js';
import { api, APIError, lang, swatchOf, t, tn, toast } from './ui.js';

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
  // The server answers, but with an error, as a proxy does while the server behind it is down.
  failing: false,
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
const keyOf = (id) => `household:${id}`;
const key = () => keyOf(state.household.id);

function show() {
  state.data = withoutPrices(translateCategories(apply(state.server, state.queue), lang), state.household);
}

const keep = () => db.save(key(), { server: state.server, seq: state.seq, created: state.created, queue: state.queue, synced: state.synced });

// The changes that were sent or taken back, here or in another tab of the app. That one keeps its queue in the same
// place: each tells the other what it queued and what is gone, so that neither writes over what the other has, and
// whichever reaches the server first has sent a change for both.
const gone = new Set();
const tabs = new BroadcastChannel('ration');
tabs.onmessage = ({ data }) => {
  for (const id of data.gone ?? []) gone.add(id);
  if (data.household !== state.household?.id) return;
  state.queue = [...state.queue, ...(data.queued ?? []).filter((o) => !state.queue.some((x) => x.id === o.id))].filter((o) => !gone.has(o.id));
  show();
  render();
};

export async function chooseHousehold(household) {
  state.household = household;
  localStorage.setItem('household', household?.id ?? '');
  state.view = localStorage.getItem(`view:${household?.id}`) ?? '';
  events?.close();
  applyLook();
  if (!household) return;
  const kept = await db.load(key());
  Object.assign(state, {
    server: kept?.server ?? null, seq: kept?.seq ?? null, created: kept?.created ?? null, queue: (kept?.queue ?? []).filter((o) => !gone.has(o.id)), synced: kept?.synced ?? null, recent: null,
  });
  show();
  listen();
  sync();
}

// listed are the households the user's list shows: neither hidden by them nor archived.
export const listed = (households = []) => households.filter((x) => !x.hidden && !x.archived);

// refreshMe fetches the user and their households again and shows the one chosen, if listed, else the one shown, if
// still listed, else the first. A household that is no longer the user's, who was taken out of it or whose household
// was archived, is said to be gone, with what this phone could not send to it any more; its copy goes.
export async function refreshMe(chosen = state.household?.id) {
  state.me = await api('GET', '/api/me');
  await db.save('me', state.me);
  const was = state.household;
  if (was && !state.me.households.some((x) => x.id === was.id)) {
    toast([t('household.gone', { name: was.name }), state.queue.length > 0 && tn('household.unsent', state.queue.length)].filter(Boolean).join(' '), 'error');
    db.save(keyOf(was.id), null);
  }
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
  tabs.postMessage({ household: state.household.id, queued: ops });
  sync();
  return ops;
}

// How long a change that can be undone waits on the phone before it goes to the server.
const HOLD_MS = 5000;

// undoable makes changes as change does and offers to take them back in a toast that says text. Until then they wait on
// the phone, and so does what was queued after them and may build on them (see ready): taking them back only drops
// them from the queue.
export function undoable(text, ...changes) {
  toast(text, 'done', { label: t('action.undo'), run: held(HOLD_MS, ...changes).undo }, HOLD_MS);
}

// held makes changes as change does, which wait on the phone for ms. Until then undo takes them back, by dropping them
// from the queue, and release sends them at once; waiting says whether they still can be taken back.
function held(ms, ...changes) {
  const ids = new Set(queue(changes, ms).map((o) => o.id));
  return {
    waiting: () => state.queue.some((o) => ids.has(o.id)),
    undo: () => {
      state.queue = state.queue.filter((o) => !ids.has(o.id));
      for (const id of ids) gone.add(id);
      tabs.postMessage({ household: state.household.id, gone: [...ids] });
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

// reached notes whether the last request reached the server and what it answered, for the status line.
function reached(ok, e) {
  const was = [state.online, state.signedOut, state.failing];
  state.online = ok || e instanceof APIError;
  state.signedOut = e?.message === 'error.signed_out';
  state.failing = e?.message === 'error.server';
  if (was[0] !== state.online || was[1] !== state.signedOut || was[2] !== state.failing) render();
}

// ready are the queued changes that can go to the server now.
export const ready = () => sendable(state.server, state.queue, Date.now());

// nameOf is what a change is about, as its user knows it: a name, a plan entry's text, the product of an item.
function nameOf(data, op) {
  const row = data[op.entity]?.find((x) => x.id === op.entity_id) ?? op.fields ?? {};
  return row.name ?? row.text ?? data.products.find((p) => p.id === row.product_id)?.name ?? data.recipes.find((r) => r.id === row.recipe_id)?.name;
}

// send sends changes to a household and says what the server refused: the first by what it was about, as data has
// it, and how many more there are.
async function send(household, ops, data) {
  const { refused } = await api('POST', `/api/households/${household}/ops`, { ops: ops.map(({ hold, ...o }) => o) });
  for (const o of ops) gone.add(o.id);
  tabs.postMessage({ household, gone: ops.map((o) => o.id) });
  if (refused.length) {
    const first = ops.find((o) => o.id === refused[0].id);
    const text = [first && nameOf(data, first), t(refused[0].error)].filter(Boolean).join(': ');
    toast(refused.length > 1 ? tn('error.more', refused.length - 1, { text }) : text, 'error');
  }
  return refused;
}

// sendOthers sends what waits for the households that are not shown: a change made in one would else wait until its
// household is shown again.
async function sendOthers() {
  for (const { id } of state.me?.households ?? []) {
    if (id === state.household?.id) continue;
    const kept = await db.load(keyOf(id));
    const ops = (kept?.queue ?? []).slice(0, 200);
    if (!ops.length) continue;
    await send(id, ops, apply(kept.server, kept.queue));
    await db.update(keyOf(id), (now) => now && { ...now, queue: now.queue.filter((o) => !gone.has(o.id)) });
  }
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
  if (!state.household) return;
  // The household shown may be another one by the time the server answers: what it answers is for the one asked
  // about, and is left to that one's next turn.
  const { id } = state.household;
  const shown = () => state.household?.id === id;
  try {
    const before = state.seq;
    let saved = 0;
    let failed = null;
    const ops = ready().slice(0, 200);
    if (ops.length) {
      try {
        const refused = await send(id, ops, state.data);
        if (!shown()) return;
        state.queue = state.queue.filter((o) => !gone.has(o.id));
        saved = ops.length - refused.length;
      } catch (e) {
        // What the server could not take must not keep the phone from what the others did.
        if (e.message !== 'error.server') throw e;
        failed = e;
      }
    }
    const pulled = await api('GET', `/api/households/${id}${state.seq == null ? '/changes' : `/changes?since=${state.seq}&created=${state.created}`}`);
    if (!shown()) return;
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
    if (failed) throw failed;
    reached(true);
    render();
    // The server takes 200 changes at a time: the rest follows at once.
    if (ready().length) sync();
    const hold = Math.min(...state.queue.map((o) => o.hold).filter((h) => h > Date.now()));
    if (Number.isFinite(hold)) retry = setTimeout(sync, hold - Date.now());
    await sendOthers().catch(() => {});
  } catch (e) {
    // The household is no longer the user's: the app goes on with those they still have, instead of sending to it for
    // ever. Without an answer to who they are, it asks again later.
    if (e.message === 'error.not_found') {
      await refreshMe().catch(() => {});
      if (shown()) retry = setTimeout(sync, 10_000);
      return;
    }
    reached(false, e);
    if (shown()) render();
    if (!state.signedOut) retry = setTimeout(sync, 10_000);
  }
}

let events;
let again;

// listen follows the household's event stream: each event carries its latest number, and a higher one than the
// phone's means there is something to get. An event named me says that what the server tells about the user and their
// households changed: a role, a name, whether the household follows prices.
function listen() {
  clearTimeout(again);
  events?.close();
  const stream = new EventSource(path('/events'));
  events = stream;
  stream.onopen = () => {
    state.live = true;
    render();
    // The server may be a newer one than the app that is open.
    navigator.serviceWorker?.ready.then((r) => r.update()).catch(() => {});
  };
  stream.onerror = () => {
    state.live = false;
    render();
    // The browser tries a stream again by itself, but not one the server answered with an error, as a proxy does while
    // the server behind it restarts.
    if (stream.readyState === EventSource.CLOSED && !state.signedOut) again = setTimeout(resume, 10_000);
  };
  stream.onmessage = (e) => {
    if (state.seq == null || Number(e.data) !== state.seq) sync();
  };
  stream.addEventListener('me', () => refreshMe().catch(() => {}));
}

// Back online or in front, the phone catches up at once, without waiting for the event stream's next try, and opens
// the stream anew: a phone drops the stream of an app in the background, and does not always say so. It asks who the
// user is as well: someone may have added them to a household while the app had none to listen to.
function resume() {
  refreshMe().catch(() => {});
  if (!state.household) return;
  listen();
  sync();
}

// A phone may stop an app for good once it is hidden: what a toast could still take back goes to the server now, and
// the toast with it. What waits longer than a toast does, waits for something else.
function release() {
  const toasted = (o) => o.hold - o.at <= HOLD_MS;
  if (!state.household || !state.queue.some(toasted)) return;
  for (const o of state.queue) if (toasted(o)) delete o.hold;
  document.querySelector('.toast:has(.undo)')?.remove();
  keep();
  sync();
}

addEventListener('online', resume);
addEventListener('pageshow', (e) => e.persisted && resume());
document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? resume() : release()));
addEventListener('pagehide', release);
addEventListener('offline', () => reached(false));
