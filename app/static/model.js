// What the list shows and how quick add reads its input. No DOM here, so node --test can run it (app/jstest).

// A package is measured in packageUnits. An item's amount may also count packages: without a unit, or in bunches.
export const packageUnits = ['g', 'kg', 'ml', 'l', 'pc'];
export const units = ['', ...packageUnits, 'bunch'];

// ownUnit is the household's own unit a word names, such as "Dose" or "6er", if it has one: by its name or the plural
// of it, "Dosen". A word is never taken for the singular of a name: "6" is not a "6er".
export function ownUnit(own, word) {
  const w = normalize(word);
  return units.includes(w) ? undefined : (own ?? []).find((u) => [w, ...singulars(w)].includes(normalize(u.name)));
}

// shows tells whether the view of store, or of none for "All", shows a product: one bought there, or anywhere and in
// a category the store has.
export function shows(product, store) {
  if (!store || product.store_ids.includes(store.id)) return true;
  return product.store_ids.length === 0 && !store.hidden_categories?.includes(product.category_id);
}

// defaultCategories are the categories a household starts with, as app/sync.go has them, in each language.
const defaultCategories = {
  de: ['Obst & Gemüse', 'Brot & Backwaren', 'Milchprodukte & Eier', 'Fleisch & Fisch', 'Vorrat', 'Tiefkühl', 'Getränke', 'Süsses & Snacks', 'Drogerie', 'Haushalt'],
  en: ['Fruit & vegetables', 'Bread & bakery', 'Dairy & eggs', 'Meat & fish', 'Pantry', 'Frozen', 'Drinks', 'Sweets & snacks', 'Toiletries', 'Household'],
  pt: ['Fruta e legumes', 'Pão e pastelaria', 'Laticínios e ovos', 'Carne e peixe', 'Despensa', 'Congelados', 'Bebidas', 'Doces e snacks', 'Higiene', 'Casa'],
};

// The default categories' places in their lists, by name in lower case, as the server tells names apart.
const defaultPlaces = new Map(Object.values(defaultCategories).flatMap((names) => names.map((n, i) => [n.toLowerCase(), i])));

// categoryName is a category's name as lang shows it: a default one in lang, whichever language it is written in;
// any other as it is.
export const categoryName = (name, lang) => defaultCategories[lang]?.[defaultPlaces.get(name.toLowerCase())] ?? name;

// translateCategories shows a default category in lang, whichever language the household was created in; one renamed
// keeps its name.
export function translateCategories(data, lang) {
  return { ...data, categories: data.categories.map((c) => ({ ...c, name: categoryName(c.name, lang) })) };
}

// aisles are the categories a store has: the household's and its own. Without a store, the household's.
export const aisles = (categories, store) => categories.filter((c) => !c.store_id || c.store_id === store?.id);

// withoutPrices leaves out the prices a household does not follow: all of them, or those of a store it follows none
// at. Nothing then has a cost to show.
export function withoutPrices(data, household) {
  const off = new Set(data.stores.filter((s) => s.prices === false).map((s) => s.id));
  if (household?.prices !== false && !off.size) return data;
  return { ...data, prices: household?.prices === false ? [] : data.prices.filter((p) => !off.has(p.store_id)) };
}

// showing is the stores whose view shows a product: those it is sold at, or the one whose own aisle it is in.
export function showing(data, product) {
  const only = data.categories.find((c) => c.id === product.category_id)?.store_id;
  return data.stores.filter((s) => shows(product, s) && (!only || only === s.id));
}

// categoryOrder is the order of the categories in the view of store: its aisles, then the categories its order
// leaves out in the household's order.
export function categoryOrder(categories, store) {
  const known = new Set(categories.map((c) => c.id));
  const first = (store?.category_order ?? []).filter((id) => known.has(id));
  return [...first, ...categories.map((c) => c.id).filter((id) => !first.includes(id))];
}

// groups are the items the view of store shows, by category in the view's order, by name within one.
export function groups(data, store) {
  const products = new Map(data.products.map((p) => [p.id, p]));
  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const byCategory = new Map();
  for (const item of data.items) {
    const product = products.get(item.product_id);
    if (!product || !shows(product, store)) continue;
    // What is in an aisle only another store has is not found here.
    const only = categories.get(product.category_id)?.store_id;
    if (store && only && only !== store.id) continue;
    if (!byCategory.has(product.category_id)) byCategory.set(product.category_id, []);
    byCategory.get(product.category_id).push({ item, product });
  }
  return categoryOrder(data.categories, store)
    .filter((id) => byCategory.has(id))
    .map((id) => ({
      category: categories.get(id),
      entries: byCategory.get(id).sort((a, b) => a.product.name.localeCompare(b.product.name)),
    }));
}

// normalize makes names comparable: lower case, without accents, so "creme" finds "Crème fraîche".
export function normalize(s) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

// stem strips German and English plural endings, so that "gurken" suggests "Salatgurke".
function stem(word) {
  return word.replace(/(en|n|e|s)$/, '');
}

// The endings German, English and Portuguese form plurals with, and what the singular has in their place.
const plurals = [['s', ''], ['es', ''], ['n', ''], ['en', ''], ['e', ''], ['er', ''], ['ies', 'y'], ['oes', 'ao'], ['aes', 'ao']];
const singulars = (word) => plurals.filter(([end]) => word.endsWith(end)).map(([end, to]) => word.slice(0, -end.length) + to);

// sameWords tells whether two names are one, word for word, in the singular or the plural: "Gurken" is "Gurke",
// "lemon" is "Lemons", "limões" is "Limão" and "Nüsse" is "Nuss".
const sameWords = (a, b) => {
  const x = normalize(a).split(' ');
  const y = normalize(b).split(' ');
  return x.length === y.length && x.every((w, i) => w === y[i] || singulars(w).includes(y[i]) || singulars(y[i]).includes(w));
};

// named is the product a name means: the one of exactly this name, else one it is the singular or the plural of, so
// that "Eis" is not "Ei" where both are.
const named = (products, name) => products.find((p) => normalize(p.name) === normalize(name)) ?? products.find((p) => sameWords(p.name, name));

const unitWords = {
  g: 'g', gr: 'g', gramm: 'g', kg: 'kg', kilo: 'kg', ml: 'ml', cl: 'cl', dl: 'dl', l: 'l', liter: 'l', litre: 'l',
  stk: 'pc', 'stk.': 'pc', stück: 'pc', stueck: 'pc', st: 'pc', 'st.': 'pc', pc: 'pc', pcs: 'pc', x: 'pc', '×': 'pc',
  pack: 'pc', packs: 'pc', packung: 'pc', packungen: 'pc', pck: 'pc', 'pck.': 'pc', pkg: 'pc', 'pkg.': 'pc',
  dose: 'pc', dosen: 'pc', can: 'pc', cans: 'pc', pacote: 'pc', pacotes: 'pc', lata: 'pc', latas: 'pc',
  bund: 'bunch', bunch: 'bunch', molho: 'bunch',
};
const number = String.raw`(\d+\/\d+|\d+(?:[.,]\d+)?|½|¼|¾)`;
const unit = String.raw`(?:\s*(${Object.keys(unitWords).map((u) => u.replace('.', '\\.')).join('|')})(?=\s|$))?`;
const leading = new RegExp(String.raw`^${number}${unit}\s+(.+)$`, 'iu');
const trailing = new RegExp(String.raw`^(.+?)\s+${number}${unit}$`, 'iu');
const fractions = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

// An amount in one of the household's own units, before or after the text, and the unit alone, which is one of it:
// the pattern, and its groups for the amount, the unit and the text.
const ownForms = [
  [new RegExp(String.raw`^${number}\s*(\S+)\s+(.+)$`, 'u'), 1, 2, 3],
  [new RegExp(String.raw`^(.+?)\s+${number}\s*(\S+)$`, 'u'), 2, 3, 1],
  [/^(\S+)\s+(.+)$/u, 0, 1, 2],
  [/^(.+)\s+(\S+)$/u, 0, 2, 1],
];

// quantity reads an amount and a unit at the start or the end of what someone typed: "2 Zitronen", "500g Mehl",
// "Milch 2 l". What is left is the text. One of the household's own units counts before the app's, in the plural too,
// and without a number it is one: "2 Dosen Tomaten", "6er Bier".
export function quantity(input, own = []) {
  const s = input.trim();
  for (const [form, amount, unit, text] of own.length ? ownForms : []) {
    const found = s.match(form);
    const mine = found && ownUnit(own, found[unit]);
    if (mine) return { amount: amount ? toNumber(found[amount]) : 1, unit: mine.name, text: found[text].trim() };
  }
  let m = s.match(leading);
  if (m) return { ...millilitres(toNumber(m[1]), unitWords[m[2]?.toLowerCase()] ?? ''), text: m[3].trim() };
  m = s.match(trailing);
  if (m) return { ...millilitres(toNumber(m[2]), unitWords[m[3]?.toLowerCase()] ?? ''), text: m[1].trim() };
  return { amount: null, unit: '', text: s };
}

function toNumber(s) {
  return fractions[s] ?? (s.includes('/') ? s.split('/').reduce((a, b) => a / b) : Number(s.replace(',', '.')));
}

// Centilitres and decilitres are millilitres to buy.
function millilitres(amount, unit) {
  if (unit !== 'cl' && unit !== 'dl') return { amount, unit };
  return { amount: Math.round(amount * (unit === 'cl' ? 10 : 100) * 100) / 100, unit: 'ml' };
}

// quickAdd reads what someone typed in the add screen: the amount, the product it names (also in the plural, and
// followed by a note, as in "2 Gurken Nostrami"), and the note. Without a product, text is the new product's name.
export function quickAdd(input, products, own = []) {
  // A product named exactly what was typed is meant whole: "Pampers 4" and "7 Up" hold no amount.
  const whole = products.find((p) => normalize(p.name) === normalize(input));
  if (whole) return { amount: null, unit: '', text: input.trim(), product: whole, note: '' };
  const q = quantity(input, own);
  const words = q.text.split(/\s+/);
  for (let n = words.length; n > 0; n--) {
    const product = named(products, words.slice(0, n).join(' '));
    if (product) return { ...q, product, note: words.slice(n).join(' ') };
  }
  return { ...q, product: null, note: '' };
}

// suggestions are the products that fit the text, the closest first; without text, the ones added most often.
export function suggestions(products, text, limit = 8) {
  const q = normalize(text);
  if (!q) {
    return products.filter((p) => p.added > 0).sort((a, b) => b.added - a.added || a.name.localeCompare(b.name)).slice(0, limit);
  }
  const rank = (p) => {
    const name = normalize(p.name);
    if (name === q || sameWords(p.name, text)) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(' ').some((w) => w.startsWith(q))) return 2;
    if (name.includes(q) || name.includes(stem(q))) return 3;
    return -1;
  };
  return products
    .map((p) => ({ p, r: rank(p) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || b.p.added - a.p.added || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map((x) => x.p);
}

// isChecked tells whether an item is checked off.
export const isChecked = (item) => item.checked_at != null;

const defaults = {
  stores: { position: 0, category_order: [], hidden_categories: [], currency: null, vat_refund: false, vat_reduced: null, vat_standard: null, vat_minimum: null, prices: true },
  categories: { position: 0, vat_rate: 'reduced', staple: false, store_id: null },
  products: { store_ids: [], added: 0, package_amount: null, package_unit: '', vat_rate: null, staple: false, loose: false },
  units: { package_amount: null, package_unit: '' },
  items: { amount: null, unit: '', note: '', checked_at: null, checked_by: null, checked_store_id: null, plan: [] },
  prices: { created_by: null },
  trips: { by: null, items: [] },
  sources: {},
  folders: {},
  recipes: { source_id: null, url: null, book: null, folder_id: null, note: '', yield: null, portions: null, minutes: null, nutrition: null, ingredients: [], steps: [], image: null },
  plan_entries: { recipe_id: null, url: null, text: null, state: 'idea', date: null, portions: null, added: 0, added_by: null },
  cooked: { recipe_id: null },
  ingredient_mappings: { product_id: null },
  receipts: { lines: [], state: 'review', store_id: null },
  receipt_matches: { product_id: null },
};

const byPosition = (a, b) => a.position - b.position || a.name.localeCompare(b.name);

function copy(data) {
  return { ...Object.fromEntries(Object.keys(defaults).map((k) => [k, [...(data?.[k] ?? [])]])), rates: data?.rates ?? {}, rate_dates: data?.rate_dates ?? {}, members: data?.members ?? [] };
}

// remove takes an entity off the list with what goes with it, as the server does: a product's item, a store on
// products and on the items checked off there.
function remove(d, entity, id) {
  const gone = d[entity].find((x) => x.id === id);
  d[entity] = d[entity].filter((x) => x.id !== id);
  // An own recipe's plan entries stay as notes with its name, and its history keeps the name it was cooked under.
  if (entity === 'recipes' && gone) {
    d.plan_entries = d.plan_entries.map((e) => (e.recipe_id === id ? { ...e, recipe_id: null, text: e.text ?? gone.name } : e));
    d.cooked = d.cooked.map((c) => (c.recipe_id === id ? { ...c, recipe_id: null } : c));
  }
  if (entity === 'folders') d.recipes = d.recipes.map((r) => (r.folder_id === id ? { ...r, folder_id: null } : r));
  if (entity === 'products') {
    d.items = d.items.filter((i) => i.product_id !== id);
    d.prices = d.prices.filter((p) => p.product_id !== id);
    d.ingredient_mappings = d.ingredient_mappings.filter((m) => m.product_id !== id);
    d.receipt_matches = d.receipt_matches.filter((m) => m.product_id !== id);
  }
  if (entity === 'stores') {
    d.categories = d.categories.map((c) => (c.store_id === id ? { ...c, store_id: null } : c));
    d.prices = d.prices.filter((p) => p.store_id !== id);
    d.trips = d.trips.map((t) => (t.store_id === id ? { ...t, store_id: null } : t));
    d.receipts = d.receipts.map((r) => (r.store_id === id ? { ...r, store_id: null } : r));
    d.products = d.products.map((p) => (p.store_ids.includes(id) ? { ...p, store_ids: p.store_ids.filter((s) => s !== id) } : p));
    d.items = d.items.map((i) => (i.checked_store_id === id ? { ...i, checked_store_id: null } : i));
  }
}

// apply is the household as it will be once the server has the operations a phone has not sent yet.
export function apply(data, ops) {
  const d = copy(data);
  for (const op of ops) {
    const list = d[op.entity];
    if (!list) continue;
    if (op.delete) {
      remove(d, op.entity, op.entity_id);
      continue;
    }
    const i = list.findIndex((x) => x.id === op.entity_id);
    if (i >= 0) {
      list[i] = { ...list[i], ...op.fields };
    } else {
      list.push({ id: op.entity_id, ...defaults[op.entity], ...op.fields });
      if (op.entity === 'items') {
        d.products = d.products.map((p) => (p.id === op.fields.product_id ? { ...p, added: p.added + 1 } : p));
      }
    }
  }
  d.stores.sort(byPosition);
  d.categories.sort(byPosition);
  return d;
}

// sendable are the queued changes that can go to the server now. One that can still be taken back waits until its
// hold is over, and so does what was queued after it, except a change to a row the server has that has nothing to do
// with a row that waits: checking off an item does not wait for the toast of another one's removal.
export function sendable(data, ops, now) {
  const first = ops.findIndex((o) => o.hold > now);
  if (first < 0) return ops;
  const waiting = [];
  return ops.filter((o, i) => {
    const about = JSON.stringify(o);
    const goes = i < first || (!(o.hold > now) && !o.delete && !waiting.some((id) => about.includes(id)) && (data?.[o.entity] ?? []).some((x) => x.id === o.entity_id));
    if (!goes) waiting.push(o.entity_id);
    return goes;
  });
}

// merge puts what the server sent into the phone's copy: all of it, or the rows that changed and the IDs of those gone.
export function merge(data, pulled) {
  if (pulled.full) return apply(pulled, []);
  const d = copy(data);
  for (const entity of Object.keys(defaults)) {
    for (const row of pulled[entity] ?? []) {
      const i = d[entity].findIndex((x) => x.id === row.id);
      if (i >= 0) d[entity][i] = row;
      else d[entity].push(row);
    }
  }
  for (const { entity, id } of pulled.deleted) {
    if (d[entity]) d[entity] = d[entity].filter((x) => x.id !== id);
  }
  d.rates = pulled.rates ?? d.rates;
  d.rate_dates = pulled.rate_dates ?? d.rate_dates;
  d.members = pulled.members ?? d.members;
  d.stores.sort(byPosition);
  d.categories.sort(byPosition);
  return d;
}

// addToList is the change that puts a product on the list, for a plan entry if link names one ({entry_id, amount,
// unit}). One already there gets the amount added when the units are of one dimension, pieces to a bare number too, and
// keeps both amounts when they aren't, "500 g + 2", the second as format writes it; one checked off is wanted again, so
// it is unchecked with the new amount.
export function addToList(data, product, { amount = null, unit = '', note = '' }, link = null, format = (n, u) => `${n} ${u === 'pc' || u === 'bunch' ? '' : u}`.trim()) {
  const item = data.items.find((i) => i.product_id === product.id);
  if (!item) {
    return { entity: 'items', entity_id: crypto.randomUUID(),
      fields: { product_id: product.id, amount, unit, note, checked_at: null, checked_store_id: null, ...(link && { plan: [link] }) } };
  }
  const fields = { note: note || item.note, checked_at: null, checked_store_id: null };
  if (link) {
    // Two lines of a recipe for one product, "200 g Mozzarella" and "50 g Mozzarella", are one share of the item.
    const mine = !isChecked(item) && (item.plan ?? []).find((l) => l.entry_id === link.entry_id);
    const both = mine && mine.unit === link.unit && mine.amount != null && link.amount != null;
    fields.plan = [...(item.plan ?? []).filter((l) => l.entry_id !== link.entry_id), both ? { ...link, amount: mine.amount + link.amount } : link];
  }
  if (isChecked(item) || (amount != null && item.amount == null)) {
    Object.assign(fields, { amount, unit });
  } else if (amount != null && (item.unit || 'pc') === (unit || 'pc')) {
    fields.amount = item.amount + amount;
  } else if (amount != null && base[unit] && base[item.unit] && base[unit][0] === base[item.unit][0]) {
    fields.amount = item.amount + (amount * base[unit][1]) / base[item.unit][1];
  } else if (amount != null) {
    fields.note = [fields.note, `+ ${format(amount, unit)}`].filter(Boolean).join(' ');
  }
  return { entity: 'items', entity_id: item.id, fields };
}

// Units of one dimension compare with each other: in kilograms, litres or pieces. A bunch compares with none: it is
// a package, whatever that holds.
const base = { g: ['kg', 0.001], kg: ['kg', 1], ml: ['l', 0.001], l: ['l', 1], pc: ['pc', 1], bunch: ['bunch', 1] };

// prices reckons with a household's prices: in the currency of a store, or of the household for the "All" view, at
// today's rates, and for a store with a VAT refund without VAT. See docs/domain-model.md §Prices.
export function prices(data, householdCurrency) {
  const stores = new Map(data.stores.map((s) => [s.id, s]));
  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const latest = new Map();
  for (const p of data.prices ?? []) {
    const k = `${p.product_id} ${p.store_id}`;
    if (!latest.has(k) || latest.get(k).at < p.at) latest.set(k, p);
  }
  const currencyOf = (store) => store?.currency ?? householdCurrency;
  // rate is so many of the household's currency for one of currency, or undefined before the first fetch.
  const rate = (currency) => (currency === householdCurrency ? 1 : data.rates?.[currency]);
  const convert = (amount, from, to) => {
    const r = rate(from) / rate(to);
    return Number.isFinite(r) ? amount * r : null;
  };
  const vatOf = (product, store) => {
    const which = product.vat_rate ?? categories.get(product.category_id)?.vat_rate ?? 'reduced';
    return (which === 'standard' ? store.vat_standard : store.vat_reduced) ?? 0;
  };
  const net = (row, product) => {
    const store = stores.get(row.store_id);
    return store.vat_refund ? row.price / (1 + vatOf(product, store) / 100) : row.price;
  };
  // perUnit is a price for a package per kilogram, litre or piece.
  const perUnit = (amount, row) => amount / (row.package_amount * base[row.package_unit][1]);
  // comparable is the unit price that makes stores comparable: in the household's currency, without VAT where refunded.
  const comparable = (row, product) => {
    const inHousehold = convert(net(row, product), currencyOf(stores.get(row.store_id)), householdCurrency);
    return inHousehold == null ? null : perUnit(inHousehold, row);
  };
  const at = (product, store) => latest.get(`${product.id} ${store.id}`) ?? null;

  // cheapest is the latest price, of all stores, with the lowest comparable unit price, in the dimension of near if
  // given: kilograms compare with grams, not with pieces.
  const cheapest = (product, near) => {
    let best = null;
    for (const store of data.stores) {
      const row = at(product, store);
      if (!row || (near && base[row.package_unit][0] !== base[near.package_unit][0])) continue;
      const c = comparable(row, product);
      if (c != null && (!best || c < best.unit)) best = { row, store, unit: c };
    }
    return best;
  };

  // blind says whether a price is for a pack that does not say what it holds: a receipt counts one of a product
  // without a usual package as one piece, be it a single bottle or six. Only where the product's usual package is one
  // piece is a price for one piece that of a single one.
  const blind = (row, product) => row.package_unit === 'pc' && row.package_amount === 1
    && !(product?.package_unit === 'pc' && product.package_amount === 1);

  // counted is an item's amount as a price counts it: one of the household's own units by what it holds, a "6er" six
  // pieces, where the price's package measures the same and says what it holds; else in packages, as a bare number.
  const counted = ({ amount, unit }, row, product) => {
    if (!unit || base[unit]) return { amount, unit };
    const own = ownUnit(data.units, unit);
    const holds = own?.package_amount > 0 && base[own.package_unit][0] === base[row.package_unit][0] && !blind(row, product);
    return holds ? { amount: amount * own.package_amount, unit: own.package_unit } : { amount, unit: '' };
  };

  // packages is how many packages an item asks for: its amount in the package's unit, rounded up, or its amount when
  // it has no unit or counts bunches, or one. What is sold loose is weighed out and not rounded: 50 g are a twentieth
  // of a kilogram.
  const packages = (item, row, product) => {
    if (item.amount == null) return 1;
    const { amount, unit } = counted(item, row, product);
    if (!unit || unit === 'bunch') return Math.max(1, Math.ceil(amount));
    if (base[unit][0] !== base[row.package_unit][0]) return 1;
    const n = (amount * base[unit][1]) / (row.package_amount * base[row.package_unit][1]);
    return product?.loose && base[unit][0] !== 'pc' ? n : Math.max(1, Math.ceil(n - 1e-9));
  };

  return {
    currencyOf, rate, at, cheapest, packages, comparable, net,

    // shelf is a price per kilogram, litre or piece as its store shows it: in the store's currency, with VAT.
    shelf: (row) => perUnit(row.price, row),

    // shown is what an item shows in the view of store: the price there, else the cheapest price elsewhere,
    // converted, with where it is from; its unit price; what the item costs, the price for its packages; and a hint
    // when another store is cheaper by unit price and the item costs less there, with what it costs there. The hint
    // reckons as the stores compare, without VAT where it is refunded.
    shown(item, product, store) {
      // A store without prices shows none, not even another store's.
      if (store?.prices === false) return null;
      const currency = currencyOf(store);
      const here = store && at(product, store);
      if (here) {
        const best = cheapest(product, here);
        const hereUnit = comparable(here, product);
        const n = packages(item, here, product);
        const there = best && best.store.id !== store.id && hereUnit != null && best.unit < hereUnit - 1e-9
          ? convert(net(best.row, product), currencyOf(best.store), currency) * packages(item, best.row, product)
          : null;
        const hint = there != null && there < net(here, product) * n - 1e-9 ? { store: best.store, cost: there } : null;
        return { price: here.price, cost: here.price * n, currency, row: here, unit: perUnit(here.price, here), per: base[here.package_unit][0], from: null, hint, packages: n };
      }
      const best = cheapest(product);
      if (!best) return null;
      const price = convert(best.row.price, currencyOf(best.store), currency);
      if (price == null) return null;
      const n = packages(item, best.row, product);
      return { price, cost: price * n, currency, row: best.row, unit: perUnit(price, best.row), per: base[best.row.package_unit][0], from: best.store, hint: null, packages: n };
    },

    // total is the estimated total of the entries a view shows, in its currency; for a store with a VAT refund also
    // without VAT. A price estimated from another store counts as the shelf price here, with this store's VAT in it.
    total(entries, store) {
      const refund = store?.vat_refund && store.prices !== false;
      let total = 0;
      let withoutVAT = 0;
      for (const { item, product } of entries) {
        const s = this.shown(item, product, store);
        if (!s) continue;
        total += s.cost;
        if (refund) withoutVAT += net({ store_id: store.id, price: s.price }, product) * s.packages;
      }
      return { total, currency: currencyOf(store), refund: refund ? { withoutVAT } : null };
    },
  };
}

// packagedBy says whether a product's usual package measures what unit does: a weight for kilograms.
export const packagedBy = (product, unit) => product.package_amount > 0 && base[product.package_unit]?.[0] === base[unit][0];

// receiptPrice is the price a receipt's line records for its product: a counted line's price for one, for the
// product's package; a weighed line's price for the product's package where that is a weight too, else for a kilogram,
// since what is weighed has no package of its own; any other line's total, for the quantity a member gave it. A line a
// member counted in one of the household's own units is a price for what that holds, one "6er" for six pieces, or,
// when the unit says nothing, a counted line.
export function receiptPrice({ total, quantity, weighed }, unit, product, own = []) {
  const cents = (v) => Math.round(v * 100) / 100;
  const mine = ownUnit(own, unit);
  if (mine?.package_amount > 0) return { price: cents(total / quantity), package_amount: mine.package_amount, package_unit: mine.package_unit };
  if (unit === 'pc' || !base[unit]) return { price: cents(total / quantity), package_amount: product.package_amount ?? 1, package_unit: product.package_unit || 'pc' };
  if (!weighed) return { price: total, package_amount: quantity, package_unit: unit };
  const usual = packagedBy(product, unit);
  const [amount, of] = usual ? [product.package_amount, product.package_unit] : [1, base[unit][0]];
  return { price: cents((total / (quantity * base[unit][1])) * amount * base[of][1]), package_amount: amount, package_unit: of };
}

// inTrip says whether "Done shopping" in the view of store takes an item: one checked off there or in "All", and in
// "All" every checked one. What was checked off in another store's view stays on the list, for that store's trip.
export const inTrip = (item, store) => isChecked(item) && (!store || !item.checked_store_id || item.checked_store_id === store.id);

// doneShopping is the change that ends a trip: the items the view of store shows that are in the trip leave the list
// as one trip to where, the store of the view or, in "All", the one chosen, if any. Each goes with that store's own
// price and what it cost by it, and those prices are recorded again for the store.
export function doneShopping(data, store, householdCurrency, at = new Date().toISOString(), where = store) {
  const p = prices(data, householdCurrency);
  const taken = groups(data, store).flatMap((g) => g.entries).filter((e) => inTrip(e.item, store));
  if (!taken.length) return [];
  const changes = [];
  const items = taken.map(({ item, product }) => {
    const row = where && p.at(product, where);
    if (row) {
      changes.push({ entity: 'prices', entity_id: crypto.randomUUID(),
        fields: { product_id: product.id, store_id: where.id, price: row.price, package_amount: row.package_amount, package_unit: row.package_unit, source: 'trip', at } });
    }
    return { product_id: product.id, amount: item.amount, unit: item.unit, price: row?.price ?? null,
      cost: row ? Math.round(row.price * p.packages(item, row, product) * 100) / 100 : null, currency: p.currencyOf(where) };
  });
  changes.push({ entity: 'trips', entity_id: crypto.randomUUID(), fields: { store_id: where?.id ?? null, at, items } });
  for (const { item } of taken) changes.push({ entity: 'items', entity_id: item.id, delete: true });
  // A planned entry whose last item is bought is ready.
  const gone = new Set(taken.map((e) => e.item.id));
  const entries = new Set(taken.flatMap((e) => (e.item.plan ?? []).map((l) => l.entry_id)));
  for (const entry of data.plan_entries ?? []) {
    if (entries.has(entry.id) && entry.state === 'planned'
      && !data.items.some((i) => !gone.has(i.id) && (i.plan ?? []).some((l) => l.entry_id === entry.id))) {
      changes.push({ entity: 'plan_entries', entity_id: entry.id, fields: { state: 'ready' } });
    }
  }
  return changes;
}

const spoons = /^(el|tl|essl\.?|teel\.?|tbsp|tsp|prisen?|msp\.?|pinch(es)?|cups?|tassen?|etwas|wenig|some|n\. ?b\.?)$/i;
const pieces = /^(dosen?|packungen?|pck\.?|pkg\.?|stk\.?|stück|stücke|scheiben?|cans?|packs?|pieces?|cloves?|slices?)$/i;
const bunches = /^(bund|bünde|bunch(es)?|molhos?)$/i;
const metric = { g: 'g', gr: 'g', gramm: 'g', kg: 'kg', ml: 'ml', cl: 'cl', dl: 'dl', l: 'l', liter: 'l' };

// ingredient reads an ingredient as a recipe writes it: "400g Crème fraîche", "2 Dosen Champignons (optional)",
// "1 EL Olivenöl", "1 1/2 dl Milch". Spoons, cups and pinches are no amount to buy; cans are pieces; a bunch is a
// package of its product.
export function ingredient(text) {
  let rest = text.trim();
  const optional = /\boptional\b/i.test(rest);
  // A comma and a space end the name, "Mozzarella, gerieben"; a decimal comma, "1,5 l", doesn't.
  rest = rest.replace(/\([^)]*\)/g, ' ').replace(/,\s.*$/, '').trim();
  let amount = null;
  let unit = '';
  // "ca. 200 g" is 200 g, "eine Prise" one pinch, and "2 x 400 g" 800 g.
  rest = rest.replace(/^(ca\.?|circa|etwa|about)\s+/i, '').replace(/^(eine?[nr]?|an?|uma?)\s+/i, '1 ');
  const times = rest.match(/^(\d+)\s*[x×]\s*(?=\d)/i);
  if (times) rest = rest.slice(times[0].length);
  // A number, a range, of which the upper end counts, a fraction, or a number and a fraction: "1 1/2", "1½".
  const m = rest.match(/^(?:(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+(?:[.,]\d+)?))?(?![.,]?\d|\s*[/⁄]))?\s*(\d+\s*[/⁄]\s*\d+|[½¼¾⅓⅔⅛])?\s*/);
  if (m[1] || m[3]) {
    const whole = Number((m[2] ?? m[1] ?? '0').replace(',', '.'));
    const part = m[3] ? fractions[m[3]] ?? m[3].split(/[/⁄]/).reduce((a, b) => a / b) : 0;
    amount = Math.round((whole + part) * (times?.[1] ?? 1) * 1000) / 1000;
    rest = rest.slice(m[0].length);
  }
  const word = rest.match(/^([^\s\d]+)\s*/);
  if (word && metric[word[1].toLowerCase()] && amount != null) {
    unit = metric[word[1].toLowerCase()];
    rest = rest.slice(word[0].length);
    // Centilitres and decilitres are millilitres to buy.
    if (unit === 'cl' || unit === 'dl') [amount, unit] = [amount * (unit === 'cl' ? 10 : 100), 'ml'];
  } else if (word && spoons.test(word[1])) {
    amount = null;
    rest = rest.slice(word[0].length);
  } else if (word && (pieces.test(word[1]) || bunches.test(word[1])) && amount != null) {
    unit = pieces.test(word[1]) ? 'pc' : 'bunch';
    rest = rest.slice(word[0].length);
  }
  // "1 cup of flour" is flour.
  return { amount, unit, name: rest.replace(/^of\s+/i, '').replace(/\s+/g, ' ').trim() || text.trim(), optional };
}

// scale is an amount for portions instead of the recipe's yield, rounded as one would buy it. For the recipe's own
// portions it is the amount as written: a quarter of a litre stays one.
export function scale(amount, from, to) {
  if (amount == null || !from || !to || from === to) return amount;
  const v = (amount * to) / from;
  return v >= 10 ? Math.round(v) : v >= 1 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100;
}

// yieldFor is what a recipe makes, "2 Bleche", for so many portions. The number its portions were read from follows
// them, a range, "4-6", as one number; a yield that counts something else first, "1 pie (8 servings)", gives way to
// the number alone.
export function yieldFor(recipe, portions) {
  const m = recipe.yield?.match(/\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?/);
  return m && parseFloat(m[0].replace(',', '.')) === recipe.portions ? recipe.yield.replace(m[0], String(portions)) : String(portions);
}

// productFor is the product an ingredient means: the one remembered for its name, never (null, for water), or one
// with its name, also in the plural; undefined when nothing fits and someone has to choose.
export function productFor(data, name) {
  const mapping = data.ingredient_mappings.find((m) => normalize(m.name) === normalize(name));
  if (mapping) return mapping.product_id ? data.products.find((p) => p.id === mapping.product_id) ?? undefined : null;
  return named(data.products, name) ?? undefined;
}

// recipeCost is what the amounts a recipe uses cost for so many portions, at each product's cheapest latest price in
// the household's currency: each line's cost, or null where it has no product or no price to reckon it from; their
// sum; that per portion, when the recipe says how many it makes; how many lines are missing; and, for a line in pieces
// with a price only per kilogram or the other way round, that dimension, which the product's weight per piece bridges.
// A line without an amount, such as salt or a spoon of oil, costs a hundredth of its product's package. What is never
// bought, such as water, and a staple without a price cost nothing and are not missing. An estimate: it is not what a
// trip costs, which buys whole packages.
export function recipeCost(data, recipe, householdCurrency, portions = recipe.portions) {
  const pricing = prices(data, householdCurrency);
  const factor = portions && recipe.portions ? portions / recipe.portions : 1;
  const other = [];
  const lines = (recipe.ingredients ?? []).map((text, i) => {
    const ing = ingredient(text);
    const product = productFor(data, ing.name);
    if (product === null) return 0;
    if (!product) return null;
    const any = pricing.cheapest(product);
    if (!any) return isStaple(data, product) ? 0 : null;
    const pack = any.unit * any.row.package_amount * base[any.row.package_unit][1];
    if (ing.amount == null) return (pack * factor) / 100;
    if (ing.unit === 'bunch') return pack * ing.amount * factor;
    const unit = ing.unit || 'pc';
    const amount = ing.amount * base[unit][1] * factor;
    const same = pricing.cheapest(product, { package_unit: unit });
    if (same) return same.unit * amount;
    const across = { pc: 'kg', kg: 'pc' }[base[unit][0]];
    const there = across && pricing.cheapest(product, { package_unit: across });
    if (!there) return null;
    const kilos = product.piece_grams / 1000;
    if (!kilos) {
      other[i] = across;
      return null;
    }
    return across === 'kg' ? there.unit * amount * kilos : (there.unit * amount) / kilos;
  });
  const total = lines.reduce((sum, c) => sum + (c ?? 0), 0);
  return { lines, total, portion: recipe.portions ? total / factor / recipe.portions : null, missing: lines.filter((c) => c == null).length, other };
}

// bought is how far an entry's shopping is: of the products its ingredients put on the list, how many are no longer on it.
// readyChanges mark a plan entry ready by hand, for what was at home or bought elsewhere: what it put on the list and is
// not checked off leaves the list, or, where another entry asked for it too, its share of it.
export function readyChanges(data, entry) {
  return [{ entity: 'plan_entries', entity_id: entry.id, fields: { state: 'ready', added: 0 } }, ...offList(data, entry)];
}

// backChanges move a plan entry a step back: a ready one is planned again, to shop for anew, and a planned one is an
// idea again, without its day and what it put on the list.
export function backChanges(data, entry) {
  if (entry.state === 'ready') return [{ entity: 'plan_entries', entity_id: entry.id, fields: { state: 'planned', added: 0 } }];
  return [{ entity: 'plan_entries', entity_id: entry.id, fields: { state: 'idea', date: null, added: 0 } }, ...offList(data, entry)];
}

// removeChanges take a plan entry out of the plan, removed or cooked, and with it what it put on the list and is not
// checked off, as marking it ready does.
export function removeChanges(data, entry) {
  return [{ entity: 'plan_entries', entity_id: entry.id, delete: true }, ...offList(data, entry)];
}

// portionChanges set the portions a plan entry is cooked for, and what it put on the list and is not checked off
// follows them: an item's share is what the recipe's lines for its product come to, or, where it is not what they
// came to before, the share scaled.
export function portionChanges(data, entry, portions) {
  const changes = [{ entity: 'plan_entries', entity_id: entry.id, fields: { portions } }];
  const recipe = data.recipes.find((r) => r.id === entry.recipe_id);
  const lines = (recipe?.ingredients ?? []).map(ingredient).filter((ing) => ing.amount != null);
  for (const item of data.items) {
    const link = (item.plan ?? []).find((l) => l.entry_id === entry.id);
    if (!link || isChecked(item)) continue;
    const mine = lines.filter((ing) => ing.unit === link.unit && productFor(data, ing.name)?.id === item.product_id);
    const sum = (to) => mine.reduce((a, ing) => a + scale(ing.amount, recipe.portions, to), 0);
    const amount = mine.length && sum(entry.portions) === link.amount ? sum(portions) : scale(link.amount, entry.portions, portions);
    if (amount === link.amount) continue;
    const same = item.amount != null && item.unit === link.unit;
    changes.push({ entity: 'items', entity_id: item.id,
      fields: { plan: item.plan.map((l) => (l === link ? { ...link, amount } : l)), ...(same && { amount: Math.max(0, item.amount - link.amount + amount) }) } });
  }
  return changes;
}

// dropChanges take an item off the list by hand. A planned entry that waits for it no longer counts it, and with its
// last item gone it is ready, as when the last one is bought.
export function dropChanges(data, item) {
  const changes = [{ entity: 'items', entity_id: item.id, delete: true }];
  for (const { entry_id: id } of item.plan ?? []) {
    const entry = data.plan_entries.find((e) => e.id === id && e.state === 'planned');
    const last = !data.items.some((i) => i.id !== item.id && (i.plan ?? []).some((l) => l.entry_id === id));
    if (!entry || (isChecked(item) && !last)) continue;
    changes.push({ entity: 'plan_entries', entity_id: id, fields: { ...(!isChecked(item) && { added: Math.max(0, entry.added - 1) }), ...(last && { state: 'ready' }) } });
  }
  return changes;
}

function offList(data, entry) {
  const changes = [];
  for (const item of data.items) {
    const link = (item.plan ?? []).find((l) => l.entry_id === entry.id);
    if (!link || isChecked(item)) continue;
    const plan = item.plan.filter((l) => l !== link);
    if (!plan.length) {
      changes.push({ entity: 'items', entity_id: item.id, delete: true });
      continue;
    }
    // ponytail: a share in another unit than the item's stays in its amount.
    const less = item.amount != null && link.amount != null && item.unit === link.unit;
    changes.push({ entity: 'items', entity_id: item.id, fields: { plan, ...(less && { amount: Math.max(0, item.amount - link.amount) }) } });
  }
  return changes;
}

export function bought(data, entry) {
  const left = data.items.filter((i) => (i.plan ?? []).some((l) => l.entry_id === entry.id)).length;
  return { of: entry.added, bought: Math.max(0, entry.added - left) };
}

// recipePicks are recipes to suggest that are not in the plan, with what speaks for each: cheap, in the cheapest third
// by cost per portion, quick, at most half an hour, and due, last cooked four weeks ago or longer. Which ones is drawn
// anew every day, so the same best ones don't always show; those with something speaking for them come first.
export function recipePicks(data, householdCurrency, today, n = 3) {
  const planned = new Set(data.plan_entries.map((e) => e.recipe_id));
  const draw = (r) => [...today + r.id].reduce((a, c) => Math.imul(a ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
  // ponytail: only the day's draw of 12 is costed, so "cheap" is relative to those; cost all recipes if that misleads.
  // What was cooked within the week is not suggested again.
  const recent = new Set(data.cooked.filter((c) => Date.parse(today) - Date.parse(c.date.slice(0, 10)) < 7 * 864e5).map((c) => c.recipe_id));
  const pool = data.recipes.filter((r) => !planned.has(r.id) && !recent.has(r.id)).map((r) => [draw(r), r]).sort((a, b) => a[0] - b[0]).slice(0, 12).map(([, recipe]) => {
    const portion = recipeCost(data, recipe, householdCurrency).portion || null;
    const last = data.cooked.filter((c) => c.recipe_id === recipe.id).map((c) => c.date).sort().at(-1);
    const days = last ? Math.round((Date.parse(today) - Date.parse(last.slice(0, 10))) / 864e5) : null;
    return { recipe, portion, days, quick: recipe.minutes > 0 && recipe.minutes <= 30, due: days >= 28 };
  });
  const costs = pool.map((p) => p.portion).filter(Boolean).sort((a, b) => a - b);
  const limit = costs.length >= 3 ? costs[Math.ceil(costs.length / 3) - 1] : -1;
  return pool.map((p) => ({ ...p, cheap: p.portion != null && p.portion <= limit }))
    .sort((a, b) => (b.cheap || b.quick || b.due) - (a.cheap || a.quick || a.due)).slice(0, n);
}

// cookedByRecipe is what was cooked, a row a recipe, or a name where the recipe is gone: how often, when last and how
// many days ago. Those last cooked four weeks ago or longer come as long, the longest ago first; the others as often,
// the most cooked first.
export function cookedByRecipe(cooked, today) {
  const rows = new Map();
  for (const c of cooked) {
    const key = c.recipe_id ?? c.name;
    const row = rows.get(key) ?? { n: 0, last: '' };
    rows.set(key, c.date > row.last ? { recipe_id: c.recipe_id, name: c.name, n: row.n + 1, last: c.date } : { ...row, n: row.n + 1 });
  }
  const all = [...rows.values()].map((r) => ({ ...r, days: Math.round((Date.parse(today) - Date.parse(r.last.slice(0, 10))) / 864e5) }));
  return {
    long: all.filter((r) => r.days >= 28).sort((a, b) => b.days - a.days),
    often: all.filter((r) => r.days < 28).sort((a, b) => b.n - a.n || a.days - b.days),
  };
}

// isStaple says whether a product is usually at home: marked so itself, or in a category that is, such as the pantry.
export function isStaple(data, product) {
  return !!product && (product.staple || !!data.categories.find((c) => c.id === product.category_id)?.staple);
}

// colours are the colours a colour of one's own is named after, as keys of "colour.*" in the translations.
const colours = [
  ['black', '#000000'], ['charcoal', '#36454f'], ['slate', '#708090'], ['grey', '#808080'], ['silver', '#c0c0c0'], ['light_grey', '#dcdcdc'],
  ['white', '#ffffff'], ['ivory', '#fffff0'], ['cream', '#fffdd0'], ['beige', '#e8dcc0'], ['sand', '#c2b280'], ['tan', '#d2b48c'],
  ['khaki', '#a89f68'], ['taupe', '#8b7d6b'], ['brown', '#8b5a2b'], ['dark_brown', '#4a2c17'], ['caramel', '#c68e3f'], ['bronze', '#cd7f32'],
  ['copper', '#b87333'], ['rust', '#a0400e'], ['ochre', '#cc7722'], ['burgundy', '#800020'], ['dark_red', '#8b0000'], ['brick', '#b03a2e'],
  ['red', '#e00000'], ['crimson', '#dc143c'], ['raspberry', '#e30b5c'], ['coral', '#ff7f50'], ['salmon', '#fa8072'], ['old_rose', '#c08081'],
  ['light_pink', '#ffc0cb'], ['pink', '#ff69b4'], ['hot_pink', '#ff1493'], ['magenta', '#ff00ff'], ['plum', '#8e4585'], ['aubergine', '#3d0c3d'],
  ['purple', '#800080'], ['violet', '#8f00ff'], ['indigo', '#4b0082'], ['lavender', '#b57edc'], ['lilac', '#c8a2c8'], ['navy', '#000080'],
  ['midnight', '#191970'], ['royal_blue', '#4169e1'], ['blue', '#0000ff'], ['cobalt', '#0047ab'], ['denim', '#1560bd'], ['steel_blue', '#4682b4'],
  ['cornflower', '#6495ed'], ['sky_blue', '#87ceeb'], ['light_blue', '#add8e6'], ['petrol', '#005f6a'], ['teal', '#008080'], ['turquoise', '#40e0d0'],
  ['cyan', '#00ffff'], ['aquamarine', '#7fffd4'], ['mint', '#98ff98'], ['emerald', '#50c878'], ['bottle_green', '#006a4e'], ['dark_green', '#006400'],
  ['forest_green', '#228b22'], ['green', '#00a000'], ['light_green', '#90ee90'], ['neon_green', '#39ff14'], ['lime', '#bfff00'], ['pistachio', '#93c572'],
  ['sage', '#9caf88'], ['moss', '#8a9a5b'], ['olive', '#808000'], ['dark_olive', '#4b5320'], ['lemon', '#fff44f'], ['yellow', '#ffe000'],
  ['light_yellow', '#fffacd'], ['vanilla', '#f3e5ab'], ['gold', '#d4af37'], ['mustard', '#e1ad01'], ['amber', '#ffbf00'], ['orange', '#ff8c00'],
  ['apricot', '#fbceb1'], ['peach', '#ffdab9'],
].map(([key, hex]) => [key, oklab(hex)]);

// oklab is a colour "#rrggbb" in Oklab, where the distance between two colours is about how different they look.
function oklab(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const [l, m, s] = [
    0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b,
    0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b,
    0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b,
  ].map(Math.cbrt);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

// colourName is the key of the named colour that looks closest to a colour "#rrggbb".
export function colourName(hex) {
  const [L, A, B] = oklab(hex);
  let best, least = Infinity;
  for (const [key, [l, a, b]] of colours) {
    // Hue and chroma count double: two colours of a hue are still named alike at a different lightness.
    const d = (L - l) ** 2 + 4 * ((A - a) ** 2 + (B - b) ** 2);
    if (d < least) [best, least] = [key, d];
  }
  return best;
}

// planFor is what an item is on the list for: each plan entry that asked for it, with its recipe and how much it
// asked for, in the order they asked.
export function planFor(data, item) {
  return (item.plan ?? []).flatMap((link) => {
    const entry = data.plan_entries.find((e) => e.id === link.entry_id);
    return entry ? [{ entry, recipe: data.recipes.find((r) => r.id === entry.recipe_id), amount: link.amount, unit: link.unit ?? '' }] : [];
  });
}
