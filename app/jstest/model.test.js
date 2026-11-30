import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToList, apply, categoryOrder, doneShopping, groups, merge, quantity, quickAdd, shows, suggestions } from '../static/model.js';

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

const household = () => ({
  stores: [coop, migros],
  categories: [fruit, dairy, drinks],
  products: products.map((p) => ({ ...p })),
  items: [
    { id: 'i1', product_id: 'p1', amount: 2, unit: 'pc', note: 'Nostrami', checked_at: null, checked_store_id: null },
    { id: 'i2', product_id: 'p2', amount: 1, unit: 'l', note: '', checked_at: '2026-12-01T10:00:00Z', checked_store_id: 'coop' },
    { id: 'i3', product_id: 'p3', amount: null, unit: '', note: '', checked_at: '2026-12-01T10:00:00Z', checked_store_id: null },
  ],
});

test('the queue applies on top of what the server sent, deletions with what goes with them', () => {
  const d = apply(household(), [
    { entity: 'items', entity_id: 'i1', fields: { note: 'bio' } },
    { entity: 'items', entity_id: 'new', fields: { product_id: 'p5' } },
    { entity: 'stores', entity_id: 'coop', delete: true },
    { entity: 'categories', entity_id: 'drinks', fields: { position: -1 } },
  ]);
  assert.equal(d.items.find((i) => i.id === 'i1').note, 'bio');
  assert.deepEqual(d.items.find((i) => i.id === 'new'), { id: 'new', amount: null, unit: '', note: '', checked_at: null, checked_by: null, checked_store_id: null, product_id: 'p5' });
  assert.equal(d.products.find((p) => p.id === 'p5').added, 2);
  assert.deepEqual(d.products.find((p) => p.id === 'p2').store_ids, []);
  assert.equal(d.items.find((i) => i.id === 'i2').checked_store_id, null);
  assert.equal(d.categories[0].id, 'drinks');
  // What the server sent stays as it was.
  assert.equal(household().items[0].note, 'Nostrami');
});

test('a pull replaces changed rows and drops those gone, or replaces all', () => {
  const d = merge(household(), { full: false, stores: [], categories: [], products: [{ ...products[0], name: 'Salatgurke' }], items: [], deleted: [{ entity: 'items', id: 'i3' }] });
  assert.equal(d.products.find((p) => p.id === 'p1').name, 'Salatgurke');
  assert.deepEqual(d.items.map((i) => i.id), ['i1', 'i2']);
  assert.deepEqual(merge(household(), { full: true, stores: [], categories: [], products: [], items: [], deleted: [] }).items, []);
});

test('adding a product on the list adds to its amount, and unchecks one checked off', () => {
  const d = household();
  assert.deepEqual(addToList(d, products[0], { amount: 3, unit: 'pc' }).fields, { note: 'Nostrami', checked_at: null, checked_store_id: null, amount: 5 });
  assert.deepEqual(addToList(d, products[0], { amount: 1, unit: 'kg' }).fields, { note: 'Nostrami', checked_at: null, checked_store_id: null, amount: 1, unit: 'kg' });
  assert.deepEqual(addToList(d, products[0], { note: 'bio' }).fields, { note: 'bio', checked_at: null, checked_store_id: null });
  assert.deepEqual(addToList(d, products[1], { amount: 2, unit: 'l' }).fields, { note: '', checked_at: null, checked_store_id: null, amount: 2, unit: 'l' });
  const created = addToList(d, products[4], { amount: 6, unit: '' });
  assert.equal(created.entity_id.length, 36);
  assert.deepEqual(created.fields, { product_id: 'p5', amount: 6, unit: '', note: '', checked_at: null, checked_store_id: null });
});

test('done shopping takes the checked items the view shows', () => {
  const ids = (ops) => ops.map((o) => o.entity_id).sort();
  assert.deepEqual(ids(doneShopping(household(), migros)), ['i3']);
  assert.deepEqual(ids(doneShopping(household(), coop)), ['i2', 'i3']);
  assert.deepEqual(ids(doneShopping(household(), null)), ['i2', 'i3']);
});
