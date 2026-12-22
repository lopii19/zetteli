import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToList, aisles, apply, backChanges, bought, categoryName, categoryOrder, cookedByRecipe, doneShopping, dropChanges, groups, ingredient, merge, portionChanges, prices, productFor, quantity, quickAdd, receiptPrice, recipeCost, readyChanges, recipePicks, removeChanges, scale, sendable, translateCategories, showing, shows, suggestions, withoutPrices, yieldFor } from '../static/model.js';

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
  assert.deepEqual(showing(data, products[1]), [coop]);
  assert.deepEqual(showing(data, products[0]), [coop, migros]);
  assert.deepEqual(showing({ ...data, categories: [{ ...fruit, store_id: 'migros' }] }, products[0]), [migros]);
});

test('a store leaves out the categories it does not have, but for what is bought there', () => {
  const ikea = { id: 'ikea', name: 'Ikea', category_order: [], hidden_categories: ['fruit', 'drinks'] };
  assert.ok(!shows(products[0], ikea));
  assert.ok(shows(products[2], ikea));
  assert.ok(shows({ ...products[0], store_ids: ['ikea'] }, ikea));
  assert.deepEqual(names(groups(data, ikea)), [['Milchprodukte', ['Crème fraîche']]]);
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
  // Decilitres and centilitres are bought as millilitres, a pack or a can as a piece.
  assert.deepEqual(quantity('2 dl Rahm'), { amount: 200, unit: 'ml', text: 'Rahm' });
  assert.deepEqual(quantity('Rahm 2dl'), { amount: 200, unit: 'ml', text: 'Rahm' });
  assert.deepEqual(quantity('33 cl Bier'), { amount: 330, unit: 'ml', text: 'Bier' });
  assert.deepEqual(quantity('2 Packungen Mehl'), { amount: 2, unit: 'pc', text: 'Mehl' });
  assert.deepEqual(quantity('3 latas atum'), { amount: 3, unit: 'pc', text: 'atum' });
  assert.deepEqual(quantity('2× Butter'), { amount: 2, unit: 'pc', text: 'Butter' });
  assert.deepEqual(quantity('1/2 kg Hackfleisch'), { amount: 0.5, unit: 'kg', text: 'Hackfleisch' });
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

test('quick add finds English, Portuguese and German plurals, and the product of the exact name first', () => {
  const named = (...names) => names.map((name, i) => ({ id: `n${i}`, name }));
  const found = (input, ...names) => quickAdd(input, named(...names)).product?.name;
  assert.equal(found('lemon', 'Lemons'), 'Lemons');
  assert.equal(found('2 tomatoes', 'Tomato'), 'Tomato');
  assert.equal(found('onion', 'Onions'), 'Onions');
  assert.equal(found('berries', 'Berry'), 'Berry');
  assert.equal(found('tomates', 'Tomate'), 'Tomate');
  assert.equal(found('3 limões', 'Limão'), 'Limão');
  assert.equal(found('pães', 'Pão'), 'Pão');
  assert.equal(found('Nüsse', 'Nuss'), 'Nuss');
  assert.equal(found('6 Eier', 'Ei'), 'Ei');
  // The plural of one product is not another product that has this name.
  assert.equal(found('Eis', 'Ei', 'Eis'), 'Eis');
  assert.equal(productFor({ ingredient_mappings: [], products: named('Onions', 'Ei', 'Eis') }, 'onion').name, 'Onions');
  assert.equal(productFor({ ingredient_mappings: [], products: named('Onions', 'Ei', 'Eis') }, 'Eis').name, 'Eis');
  // A product named all that was typed is meant, numbers and all, and a longer name before a shorter one with a note.
  assert.deepEqual(quickAdd('Pampers 4', named('Pampers', 'Pampers 4')), { amount: null, unit: '', text: 'Pampers 4', product: { id: 'n1', name: 'Pampers 4' }, note: '' });
  assert.equal(quickAdd('7 Up', named('Up', '7 Up')).product.name, '7 Up');
  assert.deepEqual(quickAdd('2 Pampers 4', named('Pampers', 'Pampers 4')), { amount: 2, unit: '', text: 'Pampers 4', product: { id: 'n1', name: 'Pampers 4' }, note: '' });
  assert.equal(found('Garlic bread', 'Garlic', 'Garlic bread'), 'Garlic bread');
  assert.deepEqual(quickAdd('Garlic bread', named('Garlic')).note, 'bread');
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
  assert.deepEqual(d.items.find((i) => i.id === 'new'), { id: 'new', amount: null, unit: '', note: '', checked_at: null, checked_by: null, checked_store_id: null, plan: [], product_id: 'p5' });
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
  // A rate comes with the day it is of, and both stay when a pull brings none.
  const rated = merge(household(), { full: false, deleted: [], rates: { EUR: 0.94 }, rate_dates: { EUR: '2026-11-27' } });
  assert.deepEqual(merge(rated, { full: false, deleted: [] }).rate_dates, { EUR: '2026-11-27' });
  assert.deepEqual(apply(rated, []).rate_dates, { EUR: '2026-11-27' });
});

test('sendable holds back what can be taken back and what may build on it', () => {
  const d = household();
  const [item, other] = d.items;
  const removal = { id: 'o1', entity: 'items', entity_id: item.id, delete: true, hold: 5000 };
  const check = { id: 'o2', entity: 'items', entity_id: other.id, fields: { checked_at: 1 } };
  const again = { id: 'o3', entity: 'items', entity_id: item.id, fields: { note: 'x' } };
  const added = { id: 'o4', entity: 'items', entity_id: 'new', fields: { product_id: item.product_id } };
  const store = { id: 'o5', entity: 'stores', entity_id: 'lidl', fields: { name: 'Lidl' } };
  const there = { id: 'o6', entity: 'products', entity_id: 'p1', fields: { store_ids: ['lidl'] } };
  const before = { id: 'o0', entity: 'products', entity_id: 'p2', fields: { name: 'Hafermilch' } };
  const ops = [before, removal, check, again, added, store, there, { ...check, id: 'o7', delete: true }];
  // Until the toast is gone: what was queued before it, and the check of another item the server has.
  assert.deepEqual(sendable(d, ops, 1000).map((o) => o.id), ['o0', 'o2']);
  assert.deepEqual(sendable(d, ops, 5000), ops);
  assert.deepEqual(sendable(null, [check], 1000), [check]);
});

test('adding a product on the list adds to its amount, and unchecks one checked off', () => {
  const d = household();
  assert.deepEqual(addToList(d, products[0], { amount: 3, unit: 'pc' }).fields, { note: 'Nostrami', checked_at: null, checked_store_id: null, amount: 5 });
  // Pieces and kilograms don't add up: both are kept.
  assert.deepEqual(addToList(d, products[0], { amount: 1, unit: 'kg' }).fields, { note: 'Nostrami + 1 kg', checked_at: null, checked_store_id: null });
  assert.deepEqual(addToList(d, products[0], { note: 'bio' }).fields, { note: 'bio', checked_at: null, checked_store_id: null });
  // A bare number counts pieces, a note typed with another unit is kept, and the amount beside is written as asked.
  assert.equal(addToList(d, products[0], { amount: 3, unit: '' }).fields.amount, 5);
  assert.equal(addToList({ ...d, items: [{ ...d.items[0], unit: '' }] }, products[0], { amount: 1, unit: 'pc' }).fields.amount, 3);
  assert.equal(addToList(d, products[0], { amount: 1, unit: 'kg', note: 'bio' }).fields.note, 'bio + 1 kg');
  assert.equal(addToList(d, products[0], { amount: 1.5, unit: 'kg' }, null, (n, u) => `${String(n).replace('.', ',')} ${u}`).fields.note, 'Nostrami + 1,5 kg');
  assert.deepEqual(addToList(d, products[1], { amount: 2, unit: 'l' }).fields, { note: '', checked_at: null, checked_store_id: null, amount: 2, unit: 'l' });
  const created = addToList(d, products[4], { amount: 6, unit: '' });
  assert.equal(created.entity_id.length, 36);
  assert.deepEqual(created.fields, { product_id: 'p5', amount: 6, unit: '', note: '', checked_at: null, checked_store_id: null });
});

test('done shopping takes what was checked off in the view or in "All", as one trip to the store with its prices', () => {
  const deleted = (ops) => ops.filter((o) => o.delete).map((o) => o.entity_id).sort();
  // The oat drink was checked off at Coop: it stays on the list for a trip ended at Migros.
  assert.deepEqual(deleted(doneShopping(household(), migros, 'CHF')), ['i3']);
  assert.deepEqual(deleted(doneShopping(household(), coop, 'CHF')), ['i2', 'i3']);
  assert.deepEqual(deleted(doneShopping(household(), null, 'CHF')), ['i2', 'i3']);
  assert.deepEqual(doneShopping({ ...household(), items: [household().items[0]] }, null, 'CHF'), []);

  const row = (product, store, price) => ({ id: product + store, product_id: product, store_id: store, price, package_amount: 1, package_unit: 'l', source: 'entered', at: '2026-11-01' });
  const d = { ...household(), prices: [row('p2', 'coop', 2.25), row('p3', 'migros', 3.1)], trips: [], rates: {} };
  const at = '2026-12-01T10:00:00Z';
  const trips = (ops) => ops.filter((o) => o.entity === 'trips').map((o) => o.fields);
  const recorded = (ops) => ops.filter((o) => o.entity === 'prices').map((o) => o.fields);
  // One trip to Coop: what has no price there goes without one, not with the price of Migros.
  const ops = doneShopping(d, coop, 'CHF', at);
  assert.deepEqual(trips(ops), [{ store_id: 'coop', at, items: [
    { product_id: 'p2', amount: 1, unit: 'l', price: 2.25, cost: 2.25, currency: 'CHF' },
    { product_id: 'p3', amount: null, unit: '', price: null, cost: null, currency: 'CHF' },
  ] }]);
  assert.deepEqual(recorded(ops), [{ product_id: 'p2', store_id: 'coop', price: 2.25, package_amount: 1, package_unit: 'l', source: 'trip', at }]);
  // In "All" the trip is to the store chosen, or to none, without prices.
  const all = doneShopping(d, null, 'CHF', at, migros);
  assert.deepEqual(trips(all).map((x) => [x.store_id, x.items.map((i) => i.cost)]), [['migros', [3.1, null]]]);
  assert.deepEqual(recorded(all).map((x) => [x.product_id, x.store_id, x.price]), [['p3', 'migros', 3.1]]);
  const none = doneShopping(d, null, 'CHF', at);
  assert.deepEqual(trips(none).map((x) => [x.store_id, x.items.map((i) => i.cost)]), [[null, [null, null]]]);
  assert.deepEqual(recorded(none), []);
});

test('a receipt line records a price for one piece, and what is weighed by the kilogram or the product\'s package', () => {
  assert.deepEqual(receiptPrice({ total: 1.9, quantity: 2 }, 'pc', {}), { price: 0.95, package_amount: 1, package_unit: 'pc' });
  assert.deepEqual(receiptPrice({ total: 5.5, quantity: 2 }, 'pc', { package_amount: 200, package_unit: 'g' }), { price: 2.75, package_amount: 200, package_unit: 'g' });
  // 0.512 kg for 2.30 are 4.49 a kilogram, not a package of 0.512 kg.
  assert.deepEqual(receiptPrice({ total: 2.3, quantity: 0.512, weighed: true }, 'kg', {}), { price: 4.49, package_amount: 1, package_unit: 'kg' });
  assert.deepEqual(receiptPrice({ total: 2.3, quantity: 0.512, weighed: true }, 'kg', { package_amount: 500, package_unit: 'g' }), { price: 2.25, package_amount: 500, package_unit: 'g' });
  assert.deepEqual(receiptPrice({ total: 2.3, quantity: 0.512, weighed: true }, 'kg', { package_amount: 6, package_unit: 'pc' }), { price: 4.49, package_amount: 1, package_unit: 'kg' });
  // A pack a member gave its weight to is that package.
  assert.deepEqual(receiptPrice({ total: 2.75, quantity: 200 }, 'g', {}), { price: 2.75, package_amount: 200, package_unit: 'g' });
});

// Migros and Coop in CHF, Kaufland in EUR with a VAT refund of 7 % on food; 1 EUR is 0.94 CHF.
const shop = () => {
  const kaufland = { id: 'kaufland', name: 'Kaufland', position: 3, category_order: [], currency: 'EUR', vat_refund: true, vat_reduced: 7, vat_standard: 19, vat_minimum: 50.01 };
  const row = (product, store, price, amount, unit, at = '2026-11-20') => ({ id: `${product}-${store}-${at}`, product_id: product, store_id: store, price, package_amount: amount, package_unit: unit, source: 'entered', at });
  return {
    stores: [coop, migros, kaufland].map((s) => ({ vat_refund: false, currency: null, ...s })),
    categories: [{ ...fruit, vat_rate: 'reduced' }, { ...dairy, vat_rate: 'reduced' }, { ...drinks, vat_rate: 'reduced' }],
    products: products.map((p) => ({ ...p, vat_rate: null })),
    items: [
      { id: 'i1', product_id: 'p3', amount: 400, unit: 'g', note: '', checked_at: null },
      { id: 'i2', product_id: 'p1', amount: 2, unit: '', note: '', checked_at: null },
      { id: 'i3', product_id: 'p5', amount: null, unit: '', note: '', checked_at: null },
    ],
    prices: [
      row('p3', 'migros', 2.95, 200, 'g', '2026-11-01'), row('p3', 'migros', 3.1, 200, 'g', '2026-11-28'),
      row('p3', 'coop', 2.6, 200, 'g'), row('p3', 'kaufland', 2.35, 150, 'g'),
      row('p1', 'migros', 1.1, 1, 'pc'),
      row('p5', 'coop', 0.9, 1, 'kg'), row('p5', 'migros', 0.6, 1, 'pc'),
    ],
    trips: [],
    rates: { EUR: 0.94 },
  };
};

test('a store shows its latest price, and a hint where it is cheaper by unit price', () => {
  const d = shop();
  const p = prices(d, 'CHF');
  const migrosView = d.stores.find((s) => s.id === 'migros');
  const creme = p.shown(d.items[0], d.products.find((x) => x.id === 'p3'), migrosView);
  assert.equal(creme.price, 3.1);
  assert.equal(creme.unit.toFixed(2), '15.50');
  assert.equal(creme.per, 'kg');
  assert.equal(creme.packages, 2);
  // 400 g are two packages of 200 g: the item costs twice the price, here and at the cheaper store.
  assert.equal(creme.cost, 6.2);
  // Kaufland: 2.35 EUR / 1.07 * 0.94 = 2.06 CHF for 150 g, 13.76 CHF/kg, cheaper than Coop's 13.00? No: Coop wins.
  assert.equal(creme.hint.store.name, 'Coop');
  assert.equal(creme.hint.cost, 5.2);
  // Kaufland's view shows euros, and Coop's price in them.
  const kaufland = d.stores.find((s) => s.id === 'kaufland');
  const there = p.shown(d.items[0], d.products.find((x) => x.id === 'p3'), kaufland);
  assert.equal(there.currency, 'EUR');
  assert.equal(there.price, 2.35);
  assert.equal(there.hint.store.name, 'Coop');
  assert.equal(there.hint.cost.toFixed(2), ((2.6 / 0.94) * 2).toFixed(2));
  // A hint for a store with a VAT refund says what the item costs there without VAT, as the stores compare: three
  // packages of 150 g for 2 EUR each.
  const cheap = shop();
  cheap.prices.find((x) => x.store_id === 'kaufland').price = 2;
  const hint = prices(cheap, 'CHF').shown(d.items[0], d.products.find((x) => x.id === 'p3'), migrosView).hint;
  assert.equal(hint.store.name, 'Kaufland');
  assert.equal(hint.cost.toFixed(2), ((2 / 1.07) * 0.94 * 3).toFixed(2));
  // Cheaper by unit price, but in a package that costs more than the item does here: no hint.
  const large = shop();
  Object.assign(large.prices.find((x) => x.store_id === 'kaufland'), { price: 9, package_amount: 1, package_unit: 'kg' });
  assert.equal(prices(large, 'CHF').shown(d.items[0], d.products.find((x) => x.id === 'p3'), migrosView).hint, null);
  // The unit price a store shows is its own, in its currency and with VAT.
  assert.equal(p.shelf(d.prices.find((x) => x.store_id === 'kaufland')).toFixed(2), (2.35 / 0.15).toFixed(2));
});

test('without a price there, an item shows the cheapest elsewhere; kilograms and pieces do not compare', () => {
  const d = shop();
  const p = prices(d, 'CHF');
  const coopView = d.stores.find((s) => s.id === 'coop');
  const gurke = p.shown(d.items[1], d.products.find((x) => x.id === 'p1'), coopView);
  assert.equal(gurke.price, 1.1);
  assert.equal(gurke.from.name, 'Migros');
  assert.equal(gurke.packages, 2);
  assert.equal(gurke.cost, 2.2);
  // Apples: per kilogram at Coop, per piece at Migros. At Coop no hint, since pieces don't compare with kilograms.
  const apfel = p.shown(d.items[2], d.products.find((x) => x.id === 'p5'), coopView);
  assert.equal(apfel.price, 0.9);
  assert.equal(apfel.hint, null);
  assert.equal(p.shown(d.items[0], d.products.find((x) => x.id === 'p2'), null), null);
});

test('the total adds what each item costs in the view, and for a VAT refund without VAT', () => {
  const d = shop();
  const p = prices(d, 'CHF');
  const all = groups(d, null).flatMap((g) => g.entries);
  const kaufland = d.stores.find((s) => s.id === 'kaufland');
  // In Kaufland's view: Crème fraîche there (2.35 × 3 packages of 150 g for 400 g), Gurke from Migros, apples from Migros.
  const t = p.total(groups(d, kaufland).flatMap((g) => g.entries), kaufland);
  const gurke = (1.1 / 0.94) * 2;
  const apples = 0.6 / 0.94;
  assert.equal(t.currency, 'EUR');
  assert.equal(t.total.toFixed(2), (2.35 * 3 + gurke + apples).toFixed(2));
  // What Kaufland has no price for is estimated from Migros, and counts as a shelf price at Kaufland, VAT included.
  assert.equal(t.refund.withoutVAT.toFixed(2), ((2.35 * 3 + gurke + apples) / 1.07).toFixed(2));
  assert.equal(p.total(all, null).refund, null);
});


test('ingredients are read as recipes write them', () => {
  assert.deepEqual(ingredient('400g Crème fraîche'), { amount: 400, unit: 'g', name: 'Crème fraîche', optional: false });
  assert.deepEqual(ingredient('4 Zwiebeln rot'), { amount: 4, unit: '', name: 'Zwiebeln rot', optional: false });
  assert.deepEqual(ingredient('2 Dosen Champignons (optional)'), { amount: 2, unit: 'pc', name: 'Champignons', optional: true });
  assert.deepEqual(ingredient('4EL Olivenöl'), { amount: null, unit: '', name: 'Olivenöl', optional: false });
  assert.deepEqual(ingredient('1 Prise Salz'), { amount: null, unit: '', name: 'Salz', optional: false });
  assert.deepEqual(ingredient('etwas Thymian oder Petersilie'), { amount: null, unit: '', name: 'Thymian oder Petersilie', optional: false });
  assert.deepEqual(ingredient('200 g Mozzarella, gerieben'), { amount: 200, unit: 'g', name: 'Mozzarella', optional: false });
  assert.deepEqual(ingredient('1,5 l Milch'), { amount: 1.5, unit: 'l', name: 'Milch', optional: false });
  assert.deepEqual(ingredient('2 dl Rahm'), { amount: 200, unit: 'ml', name: 'Rahm', optional: false });
  assert.deepEqual(ingredient('½ Zitrone'), { amount: 0.5, unit: '', name: 'Zitrone', optional: false });
  assert.deepEqual(ingredient('Butter'), { amount: null, unit: '', name: 'Butter', optional: false });
  assert.deepEqual(ingredient('2-3 Karotten'), { amount: 3, unit: '', name: 'Karotten', optional: false });
  assert.deepEqual(ingredient('1/4 l Milch'), { amount: 0.25, unit: 'l', name: 'Milch', optional: false });
  assert.deepEqual(ingredient('1/2 TL Salz'), { amount: null, unit: '', name: 'Salz', optional: false });
  assert.deepEqual(ingredient('1 1/2 kg Kartoffeln'), { amount: 1.5, unit: 'kg', name: 'Kartoffeln', optional: false });
  assert.deepEqual(ingredient('1½ dl Milch'), { amount: 150, unit: 'ml', name: 'Milch', optional: false });
  assert.deepEqual(ingredient('⅓ cup sugar'), { amount: null, unit: '', name: 'sugar', optional: false });
  assert.deepEqual(ingredient('1 cup of flour'), { amount: null, unit: '', name: 'flour', optional: false });
  assert.deepEqual(ingredient('2 x 400 g tomatoes'), { amount: 800, unit: 'g', name: 'tomatoes', optional: false });
  assert.deepEqual(ingredient('ca. 200 g Mehl'), { amount: 200, unit: 'g', name: 'Mehl', optional: false });
  assert.deepEqual(ingredient('eine Prise Zucker'), { amount: null, unit: '', name: 'Zucker', optional: false });
  assert.deepEqual(ingredient('an onion'), { amount: 1, unit: '', name: 'onion', optional: false });
});

test('amounts scale to the portions planned, rounded as one buys', () => {
  assert.equal(scale(400, 4, 6), 600);
  assert.equal(scale(4, 4, 6), 6);
  assert.equal(scale(1, 4, 6), 1.5);
  assert.equal(scale(250, 4, 3), 188);
  assert.equal(scale(null, 4, 6), null);
  assert.equal(scale(3, null, 6), 3);
  assert.equal(scale(0.25, 4, 4), 0.25);
  assert.equal(scale(0.125, 4, 4), 0.125);
  assert.equal(scale(0.25, 4, 6), 0.38);
});

test('what a recipe makes follows the portions, a range as one number, and gives way where it counts something else', () => {
  assert.equal(yieldFor({ yield: '2 Bleche', portions: 2 }, 3), '3 Bleche');
  assert.equal(yieldFor({ yield: '4-6', portions: 4 }, 5), '5');
  assert.equal(yieldFor({ yield: 'Makes 1 9-inch pie (8 servings)', portions: 8 }, 6), '6');
  assert.equal(yieldFor({ yield: null, portions: 4 }, 6), '6');
});

test('an ingredient means the product remembered for it, or one of its name', () => {
  const d = { ...household(), ingredient_mappings: [{ id: 'm1', name: 'Gurken', product_id: 'p1' }, { id: 'm2', name: 'wasser', product_id: null }] };
  assert.equal(productFor(d, 'gurken').id, 'p1');
  assert.equal(productFor(d, 'Wasser'), null);
  assert.equal(productFor(d, 'Crème fraîche').id, 'p3');
  assert.equal(productFor(d, 'Äpfel').id, 'p5');
  assert.equal(productFor(d, 'Zitronen'), undefined);
});

test('adding for a plan entry links the item; amounts of other units are kept beside', () => {
  const d = household();
  const link = { entry_id: 'e1', amount: 1, unit: 'kg' };
  const op = addToList(d, products[0], { amount: 500, unit: 'g' }, link);
  assert.deepEqual(op.fields.plan, [link]);
  assert.equal(op.fields.note, 'Nostrami + 500 g');
  assert.equal(op.fields.amount, undefined);
  const kilos = { ...d, items: [{ ...d.items[0], amount: 1, unit: 'kg' }] };
  assert.equal(addToList(kilos, products[0], { amount: 500, unit: 'g' }).fields.amount, 1.5);
  const created = addToList(d, products[4], { amount: 2, unit: '' }, link);
  assert.deepEqual(created.fields.plan, [link]);
  // A second line of the same recipe for the same product adds to its share.
  const once = apply(d, [addToList(d, products[2], { amount: 200, unit: 'g' }, { entry_id: 'e1', amount: 200, unit: 'g' })]);
  const twice = addToList(once, products[2], { amount: 50, unit: 'g' }, { entry_id: 'e1', amount: 50, unit: 'g' });
  assert.equal(twice.fields.amount, 250);
  assert.deepEqual(twice.fields.plan, [{ entry_id: 'e1', amount: 250, unit: 'g' }]);
});

test('done shopping makes a planned entry ready once its last item is bought', () => {
  const d = {
    ...household(),
    plan_entries: [{ id: 'e1', state: 'planned', added: 2 }, { id: 'e2', state: 'planned', added: 2 }],
    items: [
      { id: 'i1', product_id: 'p1', amount: null, unit: '', note: '', checked_at: '2026-12-01T10:00:00Z', checked_store_id: null, plan: [{ entry_id: 'e1' }, { entry_id: 'e2' }] },
      { id: 'i2', product_id: 'p3', amount: null, unit: '', note: '', checked_at: '2026-12-01T10:00:00Z', checked_store_id: null, plan: [{ entry_id: 'e1' }] },
      { id: 'i3', product_id: 'p5', amount: null, unit: '', note: '', checked_at: null, checked_store_id: null, plan: [{ entry_id: 'e2' }] },
    ],
    prices: [],
  };
  const ready = doneShopping(d, null, 'CHF').filter((o) => o.entity === 'plan_entries');
  assert.deepEqual(ready, [{ entity: 'plan_entries', entity_id: 'e1', fields: { state: 'ready' } }]);
  assert.deepEqual(bought(d, d.plan_entries[1]), { of: 2, bought: 0 });
  assert.deepEqual(bought({ ...d, items: [d.items[2]] }, d.plan_entries[1]), { of: 2, bought: 1 });
});

test('a recipe costs what its amounts cost at the cheapest unit price, without what has no price', () => {
  const d = { ...shop(), ingredient_mappings: [{ name: 'wasser', product_id: null }] };
  const recipe = { portions: 4, ingredients: ['400 g Crème fraîche', '2 Gurke', 'Salz', '125 g Wasser', '1 kg Gurke'] };
  // Coop's 13.00/kg for 400 g, two cucumbers at 1.10; salt has no product, water is never bought, and a cucumber
  // priced by the piece says nothing about a kilogram.
  const c = recipeCost(d, recipe, 'CHF');
  assert.deepEqual(c.lines.map((x) => x?.toFixed(2)), ['5.20', '2.20', undefined, '0.00', undefined]);
  assert.equal(c.total.toFixed(2), '7.40');
  assert.equal(c.portion.toFixed(2), '1.85');
  assert.equal(c.missing, 2);
  // Six portions cost half as much again, each the same.
  const six = recipeCost(d, recipe, 'CHF', 6);
  assert.equal(six.total.toFixed(2), '11.10');
  assert.equal(six.portion.toFixed(2), '1.85');
});

test("a piece's weight bridges pieces and kilograms, and a line without an amount costs a hundredth of a package", () => {
  const d = { ...shop(), ingredient_mappings: [] };
  d.products.push({ id: 'salt', name: 'Salz', category_id: 'fruit', store_ids: [], staple: true }, { id: 'pepper', name: 'Pfeffer', category_id: 'fruit', store_ids: [], staple: true });
  d.prices.push({ id: 's', product_id: 'salt', store_id: 'coop', price: 0.8, package_amount: 1, package_unit: 'kg', source: 'entered', at: '2026-11-20' });
  const recipe = { portions: 2, ingredients: ['3 Apfel', '500 g Gurke', 'Salz', 'Pfeffer'] };
  // Grams of cucumber have only a price per piece to go by; salt's kilogram is 0.80, pepper has no price.
  const without = recipeCost(d, { ...recipe, ingredients: ['2 Gurke', '500 g Gurke', 'Salz', 'Pfeffer'] }, 'CHF');
  assert.deepEqual(without.lines.map((x) => x?.toFixed(3)), ['2.200', undefined, '0.008', '0.000']);
  assert.deepEqual([without.other[1], without.missing], ['pc', 1]);
  // A cucumber of 400 g makes 500 g 1.25 pieces at 1.10. Apples keep Migros' 0.60 a piece: a price in the line's own
  // dimension comes first.
  d.products.find((p) => p.id === 'p1').piece_grams = 400;
  d.products.find((p) => p.id === 'p5').piece_grams = 200;
  const c = recipeCost(d, recipe, 'CHF');
  assert.deepEqual(c.lines.map((x) => x?.toFixed(3)), ['1.800', '1.375', '0.008', '0.000']);
  assert.equal(c.missing, 0);
});

test('recipes not in the plan are suggested, the draw of a day with what speaks for them first', () => {
  const recipes = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, name: `R${i}`, minutes: 60, ingredients: [] }));
  recipes[5].minutes = 20;
  const d = { ...shop(), recipes, plan_entries: [{ recipe_id: 'r0' }], cooked: [{ recipe_id: 'r6', date: '2026-10-01' }, { recipe_id: 'r7', date: '2026-11-30' }] };
  const picks = recipePicks(d, 'CHF', '2026-12-01');
  assert.equal(picks.length, 3);
  assert.ok(!picks.some((p) => p.recipe.id === 'r0'));
  // r7 was cooked the day before.
  assert.ok(!picks.some((p) => p.recipe.id === 'r7'));
  assert.deepEqual(picks.slice(0, 2).map((p) => p.recipe.id).sort(), ['r5', 'r6']);
  assert.ok(picks.find((p) => p.recipe.id === 'r5').quick);
  assert.deepEqual([picks.find((p) => p.recipe.id === 'r6').days, picks.find((p) => p.recipe.id === 'r6').due], [61, true]);
  assert.deepEqual(recipePicks(d, 'CHF', '2026-12-01'), picks);
  const third = new Set(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((day) => recipePicks(d, 'CHF', day)[2].recipe.id));
  assert.ok(third.size > 1);
});

test('the history by recipe has what was last cooked four weeks ago first, then what is cooked most', () => {
  const cooked = [['a', 'Pizza', '2026-11-29'], ['b', 'Curry', '2026-11-20'], ['b', 'Curry neu', '2026-11-25'], ['c', 'Gratin', '2026-11-03'],
    [null, 'Fondue', '2026-09-01'], [null, 'Fondue', '2026-08-01']].map(([recipe_id, name, date]) => ({ recipe_id, name, date }));
  const { long, often } = cookedByRecipe(cooked, '2026-12-01');
  assert.deepEqual(long.map((r) => [r.name, r.n, r.days]), [['Fondue', 2, 91], ['Gratin', 1, 28]]);
  assert.deepEqual(often.map((r) => [r.name, r.n, r.last]), [['Curry neu', 2, '2026-11-25'], ['Pizza', 1, '2026-11-29']]);
});

test('an entry marked ready takes what it put on the list off it, and only its share of what another entry asked for too', () => {
  const entry = { id: 'e1', state: 'planned' };
  const items = [
    { id: 'a', product_id: 'p1', amount: 500, unit: 'g', checked_at: null, plan: [{ entry_id: 'e1', amount: 500, unit: 'g' }] },
    { id: 'b', product_id: 'p2', amount: 300, unit: 'g', checked_at: null, plan: [{ entry_id: 'e1', amount: 100, unit: 'g' }, { entry_id: 'e2', amount: 200, unit: 'g' }] },
    { id: 'c', product_id: 'p3', amount: 1, unit: 'pc', checked_at: '2026-12-03T10:00:00Z', plan: [{ entry_id: 'e1', amount: 1, unit: 'pc' }] },
    { id: 'd', product_id: 'p4', amount: 2, unit: 'pc', checked_at: null },
  ];
  assert.deepEqual(readyChanges({ items }, entry), [
    { entity: 'plan_entries', entity_id: 'e1', fields: { state: 'ready', added: 0 } },
    { entity: 'items', entity_id: 'a', delete: true },
    { entity: 'items', entity_id: 'b', fields: { plan: [{ entry_id: 'e2', amount: 200, unit: 'g' }], amount: 200 } },
  ]);
});

test('an entry removed or cooked takes what it put on the list with it, and its portions scale its share of the list', () => {
  const entry = { id: 'e1', state: 'planned', portions: 4 };
  const items = [
    { id: 'a', product_id: 'p1', amount: 500, unit: 'g', checked_at: null, plan: [{ entry_id: 'e1', amount: 500, unit: 'g' }] },
    { id: 'b', product_id: 'p2', amount: 300, unit: 'g', checked_at: null, plan: [{ entry_id: 'e1', amount: 100, unit: 'g' }, { entry_id: 'e2', amount: 200, unit: 'g' }] },
    { id: 'c', product_id: 'p3', amount: 1, unit: 'pc', checked_at: '2026-12-03T10:00:00Z', plan: [{ entry_id: 'e1', amount: 1, unit: 'pc' }] },
  ];
  assert.deepEqual(removeChanges({ items }, entry), [
    { entity: 'plan_entries', entity_id: 'e1', delete: true },
    { entity: 'items', entity_id: 'a', delete: true },
    { entity: 'items', entity_id: 'b', fields: { plan: [{ entry_id: 'e2', amount: 200, unit: 'g' }], amount: 200 } },
  ]);
  // The share of the recipe's lines is reckoned anew from them, so that steps up and down again add no rounding;
  // another share is scaled.
  const d = { ...household(), items, ingredient_mappings: [], recipes: [{ id: 'r1', portions: 4, ingredients: ['200 g Gurke', '300 g Gurken', '1 Prise Salz'] }] };
  assert.deepEqual(portionChanges(d, { ...entry, recipe_id: 'r1' }, 3), [
    { entity: 'plan_entries', entity_id: 'e1', fields: { portions: 3 } },
    { entity: 'items', entity_id: 'a', fields: { plan: [{ entry_id: 'e1', amount: 375, unit: 'g' }], amount: 375 } },
    { entity: 'items', entity_id: 'b', fields: { plan: [{ entry_id: 'e1', amount: 75, unit: 'g' }, { entry_id: 'e2', amount: 200, unit: 'g' }], amount: 275 } },
  ]);
});

test('an item taken off the list by hand is not counted as bought, and the last one makes its entry ready', () => {
  const plan = [{ entry_id: 'e1', amount: 1, unit: 'pc' }];
  const d = {
    plan_entries: [{ id: 'e1', state: 'planned', added: 2 }],
    items: [{ id: 'a', product_id: 'p1', checked_at: null, plan }, { id: 'b', product_id: 'p2', checked_at: null, plan }, { id: 'c', product_id: 'p3', checked_at: null }],
  };
  assert.deepEqual(dropChanges(d, d.items[0]), [
    { entity: 'items', entity_id: 'a', delete: true },
    { entity: 'plan_entries', entity_id: 'e1', fields: { added: 1 } },
  ]);
  assert.deepEqual(dropChanges({ ...d, items: [d.items[1]], plan_entries: [{ id: 'e1', state: 'planned', added: 1 }] }, d.items[1]), [
    { entity: 'items', entity_id: 'b', delete: true },
    { entity: 'plan_entries', entity_id: 'e1', fields: { added: 0, state: 'ready' } },
  ]);
  assert.deepEqual(dropChanges(d, d.items[2]), [{ entity: 'items', entity_id: 'c', delete: true }]);
});

test('a ready entry steps back to planned with nothing bought yet, and a planned one to an idea without its day and its list', () => {
  const items = [
    { id: 'a', product_id: 'p1', amount: 500, unit: 'g', checked_at: null, plan: [{ entry_id: 'e1', amount: 500, unit: 'g' }] },
    { id: 'c', product_id: 'p3', amount: 1, unit: 'pc', checked_at: '2026-12-03T10:00:00Z', plan: [{ entry_id: 'e1', amount: 1, unit: 'pc' }] },
  ];
  assert.deepEqual(backChanges({ items }, { id: 'e1', state: 'ready' }), [
    { entity: 'plan_entries', entity_id: 'e1', fields: { state: 'planned', added: 0 } },
  ]);
  assert.deepEqual(backChanges({ items }, { id: 'e1', state: 'planned' }), [
    { entity: 'plan_entries', entity_id: 'e1', fields: { state: 'idea', date: null, added: 0 } },
    { entity: 'items', entity_id: 'a', delete: true },
  ]);
});

test("a default category shows in the member's language, one renamed as it is", () => {
  const data = { categories: [{ id: 'a', name: 'Vorrat' }, { id: 'b', name: 'Unser Vorrat' }, { id: 'c', name: 'Despensa' }] };
  assert.deepEqual(translateCategories(data, 'en').categories.map((c) => c.name), ['Pantry', 'Unser Vorrat', 'Pantry']);
  // So a name typed in another language, in any case, is the one the member sees: the server tells names apart so.
  assert.equal(categoryName('pantry', 'de'), 'Vorrat');
  assert.equal(categoryName('Drinks', 'de'), 'Getränke');
  assert.equal(categoryName('Unser Vorrat', 'de'), 'Unser Vorrat');
});

test('a household or a store without prices shows none, and a store has the household\'s aisles and its own', () => {
  const d = shop();
  d.stores = d.stores.map((s) => (s.id === 'migros' ? { ...s, prices: false } : s));
  const migrosView = d.stores.find((s) => s.id === 'migros');
  const creme = d.products.find((x) => x.id === 'p3');
  // Migros shows nothing, not even Coop's price, and its own prices are gone from the other views.
  const some = withoutPrices(d, { prices: true });
  assert.equal(prices(some, 'CHF').shown(d.items[0], creme, migrosView), null);
  assert.equal(prices(some, 'CHF').total(groups(some, migrosView).flatMap((g) => g.entries), migrosView).total, 0);
  assert.ok(some.prices.length > 0 && some.prices.every((x) => x.store_id !== 'migros'));
  assert.equal(prices(some, 'CHF').shown(d.items[0], creme, null).from.id, 'coop');
  assert.deepEqual(withoutPrices(d, { prices: false }).prices, []);
  assert.equal(withoutPrices(shop(), { prices: true }).prices.length, shop().prices.length);

  const categories = [fruit, { id: 'garden', name: 'Garten', store_id: 'coop' }];
  assert.deepEqual(aisles(categories, coop).map((c) => c.id), ['fruit', 'garden']);
  assert.deepEqual(aisles(categories, migros).map((c) => c.id), ['fruit']);
  assert.deepEqual(aisles(categories).map((c) => c.id), ['fruit']);
  // What is in Coop's own aisle shows at Coop and under "All", not at Migros, though it is sold anywhere.
  const withSpade = { ...household(), stores: [coop, migros], categories: [...household().categories, categories[1]],
    products: [{ id: 'spade', name: 'Spaten', category_id: 'garden', store_ids: [] }], items: [{ id: 'is', product_id: 'spade', checked_at: null }] };
  const names = (store) => groups(withSpade, store).flatMap((g) => g.entries).map((e) => e.product.name);
  assert.deepEqual([names(coop), names(migros), names(null)], [['Spaten'], [], ['Spaten']]);
  // A store that goes leaves its aisle to the household.
  const gone = apply({ ...household(), stores: [coop, migros], categories }, [{ entity: 'stores', entity_id: 'coop', delete: true }]);
  assert.equal(gone.categories.find((c) => c.id === 'garden').store_id, null);
});

test('a bunch is a package of its product: on the list it counts packages, in a recipe it costs one', () => {
  assert.deepEqual(quantity('2 Bund Petersilie'), { amount: 2, unit: 'bunch', text: 'Petersilie' });
  assert.deepEqual(ingredient('1 Bund Petersilie, gehackt'), { amount: 1, unit: 'bunch', name: 'Petersilie', optional: false });
  // Crème fraîche stands in for parsley: 3.10 for a package of 200 g at Migros, 2.60 at Coop.
  const d = shop();
  d.items[0] = { ...d.items[0], amount: 2, unit: 'bunch' };
  const p = prices(d, 'CHF');
  assert.equal(p.shown(d.items[0], d.products[2], d.stores[1]).cost.toFixed(2), '6.20');
  // Bunches add up; grams asked for beside them are kept in the note.
  const data = { ...d, plan_entries: [] };
  assert.equal(addToList(data, d.products[2], { amount: 1, unit: 'bunch' }).fields.amount, 3);
  assert.equal(addToList(data, d.products[2], { amount: 50, unit: 'g' }).fields.note, '+ 50 g');
  const c = recipeCost({ ...d, ingredient_mappings: [] }, { portions: 4, ingredients: ['1 Bund Crème fraîche'] }, 'CHF');
  assert.deepEqual(c.lines.map((x) => x.toFixed(2)), ['2.60']);
});

test('colourName', async () => {
  const { readFileSync } = await import('node:fs');
  const { colourName } = await import('../static/model.js');
  const names = ['#000000', '#ffffff', '#808080', '#454545', '#f00010', '#ff8800', '#ffd60a', '#00c000', '#12a4b2', '#0a84ff', '#556b2f', '#7a4a1a', '#ffc0cb'].map(colourName);
  assert.deepEqual(names, ['black', 'white', 'grey', 'charcoal', 'red', 'orange', 'yellow', 'green', 'teal', 'royal_blue', 'dark_olive', 'brown', 'light_pink']);
  // Every colour a colour can be named after has its name in every language.
  const keys = new Set(Array.from({ length: 4096 }, (_, i) => colourName(`#${[i >> 8, (i >> 4) & 15, i & 15].map((c) => (c * 17).toString(16).padStart(2, '0')).join('')}`)));
  for (const lang of ['en', 'de', 'pt']) {
    const strings = JSON.parse(readFileSync(new URL(`../static/i18n/${lang}.json`, import.meta.url)));
    for (const key of keys) assert.ok(strings[`colour.${key}`], `${lang}: colour.${key}`);
  }
});

test('what is sold loose costs its share of the kilogram; a package is bought whole', () => {
  const d = shop();
  const coopStore = d.stores.find((s) => s.id === 'coop');
  // Apples cost 0.90 a kilogram at Coop.
  const apple = d.products.find((x) => x.id === 'p5');
  const item = { id: 'i9', product_id: 'p5', amount: 50, unit: 'g', note: '', checked_at: '2026-12-01T10:00:00Z', checked_store_id: 'coop' };
  assert.equal(prices(d, 'CHF').shown(item, apple, coopStore).cost, 0.9);
  const loose = prices(d, 'CHF').shown(item, { ...apple, loose: true }, coopStore);
  assert.equal(loose.cost.toFixed(3), '0.045');
  assert.equal(loose.unit, 0.9);
  // The trip records what the 50 g cost, and the price a kilogram.
  const sold = { ...d, products: d.products.map((x) => (x.id === 'p5' ? { ...x, loose: true } : x)), items: [item], plan_entries: [] };
  const trip = doneShopping(sold, coopStore, 'CHF').find((c) => c.entity === 'trips').fields.items[0];
  assert.deepEqual([trip.price, trip.cost], [0.9, 0.05]);
  // Pieces stay whole, and so does a bare number.
  const p = prices(d, 'CHF');
  const each = p.at(apple, d.stores.find((s) => s.id === 'migros'));
  assert.equal(p.packages({ amount: 0.5, unit: 'pc' }, each, { ...apple, loose: true }), 1);
  assert.equal(p.packages({ amount: 2, unit: '' }, p.at(apple, coopStore), { ...apple, loose: true }), 2);
});

test("a household's own units count packages, or what they hold", () => {
  const own = [{ id: 'u1', name: 'Dose', package_amount: null, package_unit: '' }, { id: 'u2', name: '6er', package_amount: 6, package_unit: 'pc' }];
  assert.deepEqual(quantity('2 Dosen Tomaten', own), { amount: 2, unit: 'Dose', text: 'Tomaten' });
  assert.deepEqual(quantity('Tomaten 2 Dosen', own), { amount: 2, unit: 'Dose', text: 'Tomaten' });
  assert.deepEqual(quantity('6er Bier', own), { amount: 1, unit: '6er', text: 'Bier' });
  assert.deepEqual(quantity('Bier 6er', own), { amount: 1, unit: '6er', text: 'Bier' });
  assert.deepEqual(quantity('2 6er Bier', own), { amount: 2, unit: '6er', text: 'Bier' });
  // The app's units and a bare number read as before.
  assert.deepEqual(quantity('500g Mehl', own), { amount: 500, unit: 'g', text: 'Mehl' });
  assert.deepEqual(quantity('6 Lauch', own), { amount: 6, unit: '', text: 'Lauch' });
  assert.deepEqual(quantity('Gurke', own), { amount: null, unit: '', text: 'Gurke' });
  assert.deepEqual(quickAdd('2 Dosen Gurken Nostrami', products, own), { amount: 2, unit: 'Dose', text: 'Gurken Nostrami', product: products[0], note: 'Nostrami' });

  const d = { ...shop(), units: own };
  const p = prices(d, 'CHF');
  const migrosStore = d.stores.find((s) => s.id === 'migros');
  // Crème fraîche comes in packages of 200 g: two "Dosen" are two of them, as two of a unit the household no longer has.
  const creme = d.products.find((x) => x.id === 'p3');
  assert.equal(p.packages({ amount: 2, unit: 'Dose' }, p.at(creme, migrosStore), creme), 2);
  assert.equal(p.packages({ amount: 2, unit: 'Glas' }, p.at(creme, migrosStore), creme), 2);
  // Cucumbers cost 1.10 for one, as a receipt counts a pack of a product without a usual package: a "6er" is one
  // such pack. Where the product says its package is one piece, or the price says what its pack holds, it is six pieces.
  const gurke = d.products.find((x) => x.id === 'p1');
  const sixer = { amount: 1, unit: '6er' };
  assert.equal(p.shown(sixer, gurke, migrosStore).cost.toFixed(2), '1.10');
  assert.equal(p.shown(sixer, { ...gurke, package_amount: 1, package_unit: 'pc' }, migrosStore).cost.toFixed(2), '6.60');
  assert.equal(p.shown(sixer, { ...gurke, package_amount: 6, package_unit: 'pc' }, migrosStore).cost.toFixed(2), '1.10');
  const each = p.at(gurke, migrosStore);
  assert.equal(p.packages({ amount: 2, unit: '6er' }, { ...each, package_amount: 6 }, gurke), 2);
  assert.equal(p.packages({ amount: 1, unit: '6er' }, { ...each, package_amount: 12 }, gurke), 1);
  // A receipt's line counted in a "6er" records the price of six pieces, which a "12er" is two packs of; in a unit
  // that says nothing, the price for one.
  const pack = receiptPrice({ total: 19.8, quantity: 2 }, '6er', {}, own);
  assert.deepEqual(pack, { price: 9.9, package_amount: 6, package_unit: 'pc' });
  const dozen = [...own, { id: 'u3', name: '12er', package_amount: 12, package_unit: 'pc' }];
  assert.equal(prices({ ...d, units: dozen }, 'CHF').packages({ amount: 1, unit: '12er' }, { ...each, ...pack }, gurke), 2);
  assert.deepEqual(receiptPrice({ total: 3, quantity: 2 }, 'Dose', { package_amount: 400, package_unit: 'g' }, own), { price: 1.5, package_amount: 400, package_unit: 'g' });
  // What a unit holds in pieces says nothing about a package by weight: it counts packages there.
  assert.equal(p.packages({ amount: 2, unit: '6er' }, p.at(creme, migrosStore), creme), 2);

  // Amounts in one unit add up; another unit is kept beside.
  const listed = { ...d, items: [{ id: 'i1', product_id: 'p1', amount: 1, unit: 'Dose', note: '', checked_at: null }] };
  assert.equal(addToList(listed, products[0], { amount: 2, unit: 'Dose' }).fields.amount, 3);
  assert.equal(addToList(listed, products[0], { amount: 1, unit: '6er' }).fields.note, '+ 1 6er');
  assert.equal(addToList(listed, products[0], { amount: 500, unit: 'g' }).fields.note, '+ 500 g');
});

test('planFor', async () => {
  const { planFor } = await import('../static/model.js');
  const data = {
    recipes: [{ id: 'r1', name: 'Tarte flambée' }],
    plan_entries: [{ id: 'e1', recipe_id: 'r1' }, { id: 'e2', recipe_id: null, text: 'Grill bei Oma' }],
  };
  const item = { amount: 4, unit: 'pc', plan: [{ entry_id: 'e1', amount: 2, unit: 'pc' }, { entry_id: 'gone', amount: 1, unit: 'pc' }, { entry_id: 'e2', amount: 1 }] };
  // In the order asked, an entry that is gone left out, a link without a unit in none.
  assert.deepEqual(planFor(data, item).map((f) => [f.entry.id, f.recipe?.name, f.amount, f.unit]), [['e1', 'Tarte flambée', 2, 'pc'], ['e2', undefined, 1, '']]);
  assert.deepEqual(planFor(data, { amount: 1, unit: '' }), []);
});
