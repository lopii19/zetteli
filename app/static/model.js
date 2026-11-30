// What the list shows and how quick add reads its input. No DOM here, so node --test can run it (app/jstest).

export const units = ['', 'g', 'kg', 'ml', 'l', 'pc'];

// shows tells whether the view of store, or of none for "All", shows a product: one bought there or anywhere.
export function shows(product, store) {
  return !store || product.store_ids.length === 0 || product.store_ids.includes(store.id);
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

// stem strips German and English plural endings, so "Gurken" finds "Gurke" and "lemons" finds "lemon".
function stem(word) {
  return word.replace(/(en|n|e|s)$/, '');
}

const sameWords = (a, b) => {
  const x = normalize(a).split(' ');
  const y = normalize(b).split(' ');
  return x.length === y.length && x.every((w, i) => w === y[i] || stem(w) === stem(y[i]));
};

const unitWords = {
  g: 'g', gr: 'g', gramm: 'g', kg: 'kg', kilo: 'kg', ml: 'ml', l: 'l', liter: 'l', litre: 'l',
  stk: 'pc', 'stk.': 'pc', stück: 'pc', stueck: 'pc', st: 'pc', 'st.': 'pc', pc: 'pc', pcs: 'pc', x: 'pc',
};
const number = String.raw`(\d+(?:[.,]\d+)?|½|¼|¾)`;
const unit = String.raw`(?:\s*(${Object.keys(unitWords).map((u) => u.replace('.', '\\.')).join('|')})(?=\s|$))?`;
const leading = new RegExp(String.raw`^${number}${unit}\s+(.+)$`, 'iu');
const trailing = new RegExp(String.raw`^(.+?)\s+${number}${unit}$`, 'iu');
const fractions = { '½': 0.5, '¼': 0.25, '¾': 0.75 };

// quantity reads an amount and a unit at the start or the end of what someone typed: "2 Zitronen", "500g Mehl",
// "Milch 2 l". What is left is the text.
export function quantity(input) {
  const s = input.trim();
  let m = s.match(leading);
  if (m) return { amount: toNumber(m[1]), unit: unitWords[m[2]?.toLowerCase()] ?? '', text: m[3].trim() };
  m = s.match(trailing);
  if (m) return { amount: toNumber(m[2]), unit: unitWords[m[3]?.toLowerCase()] ?? '', text: m[1].trim() };
  return { amount: null, unit: '', text: s };
}

function toNumber(s) {
  return fractions[s] ?? Number(s.replace(',', '.'));
}

// quickAdd reads what someone typed in the add screen: the amount, the product it names (also in the plural, and
// followed by a note, as in "2 Gurken Nostrami"), and the note. Without a product, text is the new product's name.
export function quickAdd(input, products) {
  const q = quantity(input);
  const words = q.text.split(/\s+/);
  for (let n = words.length; n > 0; n--) {
    const name = words.slice(0, n).join(' ');
    const product = products.find((p) => sameWords(p.name, name));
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
