// The household shown and its list, as the server last sent it. Every change asks the server, then reloads.

import { api } from './ui.js';

export const state = { me: null, household: null, data: null, view: '' };

let renderScreen = () => {};
export const onRender = (fn) => { renderScreen = fn; };
export const render = () => renderScreen();

export const path = (p) => `/api/households/${state.household.id}${p}`;

export async function load() {
  state.data = await api('GET', path('/data'));
}

export function chooseHousehold(household) {
  state.household = household;
  localStorage.setItem('household', household?.id ?? '');
  state.view = localStorage.getItem(`view:${household?.id}`) ?? '';
}

// store is the store of the view shown, or null for "All".
export function store() {
  return state.data.stores.find((s) => s.id === state.view) ?? null;
}

export function setView(id) {
  state.view = id;
  localStorage.setItem(`view:${state.household.id}`, id);
}

export const products = () => new Map(state.data.products.map((p) => [p.id, p]));

// change sends a change to the household, reloads its list and shows it again.
export async function change(method, p, body) {
  const result = await api(method, path(p), body);
  await load();
  render();
  return result;
}
