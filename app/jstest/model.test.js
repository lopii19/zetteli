import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryOrder, groups, quantity, quickAdd, shows, suggestions } from '../static/model.js';

const fruit = { id: 'fruit', name: 'Obst & Gemüse' };
const dairy = { id: 'dairy', name: 'Milchprodukte' };
const drinks = { id: 'drinks', name: 'Getränke' };
const coop = { id: 'coop', name: 'Coop', category_order: ['drinks', 'gone'] };
const migros = { id: 'migros', name: 'Migros', category_order: [] };
const products = [
  { id: 'p1', name: 'Gurke', category_id: 'fruit', store_ids: [], added: 3 },
  { id: 'p2', name: 'Haferdrink', category_id: 'drinks', store_ids: ['coop'], added: 9 },
  { id: 'p3', name: 'Crème fraîche', category_id: 'dairy', store_ids: [], added: 0 },
  { id: 'p4', name: 'Zwiebeln rot', category_id: 'fruit', store_ids: [], added: 1 },
  { id: 'p5', name: 'Apfel', category_id: 'fruit', store_ids: [], added: 1 },
];
const data = {
  categories: [fruit, dairy, drinks],
  stores: [coop, migros],
  products,
  items: ['p1', 'p2', 'p3', 'p5'].map((p) => ({ id: `i${p}`, product_id: p, checked: false })),
};
const names = (gs) => gs.map((g) => [g.category.name, g.entries.map((e) => e.product.name)]);

test('a store view shows what is bought there or anywhere', () => {
  assert.ok(shows(products[0], migros));
  assert.ok(!shows(products[1], migros));
  assert.ok(shows(products[1], coop));
  assert.ok(shows(products[1], null));
});

test("a store's aisles come first, then what its order leaves out, in the household's order", () => {
  assert.deepEqual(categoryOrder(data.categories, coop), ['drinks', 'fruit', 'dairy']);
  assert.deepEqual(categoryOrder(data.categories, migros), ['fruit', 'dairy', 'drinks']);
  assert.deepEqual(categoryOrder(data.categories, null), ['fruit', 'dairy', 'drinks']);
});

test('the list groups by category in the view order and by name within one', () => {
  assert.deepEqual(names(groups(data, coop)), [
    ['Getränke', ['Haferdrink']],
    ['Obst & Gemüse', ['Apfel', 'Gurke']],
    ['Milchprodukte', ['Crème fraîche']],
  ]);
  assert.deepEqual(names(groups(data, migros)), [
    ['Obst & Gemüse', ['Apfel', 'Gurke']],
    ['Milchprodukte', ['Crème fraîche']],
  ]);
});

test('quantities are read at the start or the end', () => {
  assert.deepEqual(quantity('2 Zitronen'), { amount: 2, unit: '', text: 'Zitronen' });
  assert.deepEqual(quantity('500g Mehl'), { amount: 500, unit: 'g', text: 'Mehl' });
  assert.deepEqual(quantity('1,5 kg Kartoffeln'), { amount: 1.5, unit: 'kg', text: 'Kartoffeln' });
  assert.deepEqual(quantity('Milch 2 l'), { amount: 2, unit: 'l', text: 'Milch' });
  assert.deepEqual(quantity('½ kg Hackfleisch'), { amount: 0.5, unit: 'kg', text: 'Hackfleisch' });
  assert.deepEqual(quantity('4 Stk Eier'), { amount: 4, unit: 'pc', text: 'Eier' });
  assert.deepEqual(quantity('Gurke'), { amount: null, unit: '', text: 'Gurke' });
  // A unit is only a unit as a word of its own: "6 Lauch" is six leeks, not six litres of "auch".
  assert.deepEqual(quantity('6 Lauch'), { amount: 6, unit: '', text: 'Lauch' });
  assert.deepEqual(quantity('7up'), { amount: null, unit: '', text: '7up' });
});

test('quick add finds the product in the plural and keeps the rest as a note', () => {
  const r = quickAdd('2 Gurken Nostrami', products);
  assert.equal(r.product.name, 'Gurke');
  assert.equal(r.amount, 2);
  assert.equal(r.note, 'Nostrami');
  assert.equal(quickAdd('zwiebeln rot', products).product.name, 'Zwiebeln rot');
  assert.equal(quickAdd('creme fraiche', products).product.name, 'Crème fraîche');
  const unknown = quickAdd('3 Zitronen', products);
  assert.equal(unknown.product, null);
  assert.equal(unknown.text, 'Zitronen');
});

test('suggestions put the closest first and the usual when there is no text', () => {
  assert.deepEqual(suggestions(products, '').map((p) => p.name), ['Haferdrink', 'Gurke', 'Apfel', 'Zwiebeln rot']);
  assert.deepEqual(suggestions(products, 'gurken').map((p) => p.name), ['Gurke']);
  assert.deepEqual(suggestions(products, 'rot').map((p) => p.name), ['Zwiebeln rot']);
  assert.deepEqual(suggestions(products, 'fr').map((p) => p.name), ['Crème fraîche']);
});
