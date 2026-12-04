-- A made-up household for local development: `make dev` loads it into an empty database. Anna is the instance's and
-- the household's admin, Ben a member; each signs in with their name in lower case as password.
INSERT INTO users (subject, name, admin) VALUES ('local:anna', 'Anna', true), ('local:ben', 'Ben', false);
INSERT INTO households (name, currency, time_zone) VALUES ('Smith', 'CHF', 'Europe/Zurich');
INSERT INTO household_members SELECT 1, id, CASE name WHEN 'Anna' THEN 'admin' ELSE 'member' END FROM users;

INSERT INTO categories (household_id, name, position)
SELECT 1, name, ord FROM unnest(ARRAY['Fruit & vegetables', 'Bread & bakery', 'Dairy & eggs', 'Meat & fish', 'Pantry',
                                      'Frozen', 'Drinks', 'Sweets & snacks', 'Toiletries', 'Household']) WITH ORDINALITY AS c(name, ord);
UPDATE categories SET staple = true WHERE name = 'Pantry';
INSERT INTO stores (household_id, name, position) VALUES (1, 'Migros', 1), (1, 'Coop', 2), (1, 'Kaufland', 3), (1, 'Ikea', 4);
UPDATE stores SET category_order = ARRAY(
    SELECT c.id FROM unnest(ARRAY['Household', 'Pantry', 'Drinks']) WITH ORDINALITY AS o(name, ord) JOIN categories c ON c.name = o.name ORDER BY o.ord)
WHERE name = 'Ikea';
UPDATE stores SET category_order = ARRAY(
    SELECT c.id FROM unnest(ARRAY['Fruit & vegetables', 'Dairy & eggs', 'Meat & fish', 'Bread & bakery']) WITH ORDINALITY AS o(name, ord)
    JOIN categories c ON c.name = o.name ORDER BY o.ord)
WHERE name = 'Coop';

INSERT INTO products (household_id, name, category_id, added)
SELECT 1, p.name, c.id, p.added FROM (VALUES
    ('Red onions', 'Fruit & vegetables', 6), ('Tomatoes', 'Fruit & vegetables', 9), ('Cucumber', 'Fruit & vegetables', 7), ('Chives', 'Fruit & vegetables', 2),
    ('Lemons', 'Fruit & vegetables', 5), ('Onions', 'Fruit & vegetables', 8), ('Crème fraîche', 'Dairy & eggs', 3),
    ('Mozzarella', 'Dairy & eggs', 4), ('Milk', 'Dairy & eggs', 12), ('Eggs', 'Dairy & eggs', 10),
    ('Minced meat', 'Meat & fish', 3), ('Sandwich bread', 'Bread & bakery', 6), ('Flour', 'Pantry', 2), ('Oat drink', 'Drinks', 5),
    ('Dish soap', 'Household', 1), ('Tea lights', 'Household', 1)) AS p(name, category, added)
JOIN categories c ON c.name = p.category;
UPDATE products p SET store_ids = ARRAY[s.id] FROM stores s WHERE (p.name, s.name) IN (('Oat drink', 'Coop'), ('Tea lights', 'Ikea'));

INSERT INTO list_items (household_id, product_id, amount, unit, note, checked_at)
SELECT 1, p.id, i.amount, i.unit, i.note, CASE WHEN i.checked THEN now() END FROM (VALUES
    ('Red onions', 4, 'pc', '', false), ('Tomatoes', 1, 'kg', '', true), ('Cucumber', 2, '', 'small', false), ('Chives', NULL, '', '', false),
    ('Crème fraîche', 400, 'g', '', false), ('Mozzarella', 200, 'g', '', false), ('Minced meat', 0.5, 'kg', '', false),
    ('Flour', 1, 'kg', '', false), ('Oat drink', 1, 'l', 'Barista', false), ('Dish soap', NULL, '', '', false),
    ('Tea lights', 100, 'pc', '', false)) AS i(name, amount, unit, note, checked)
JOIN products p ON p.name = i.name;

-- Prices, made up. Kaufland is in Germany: EUR, with the VAT refund.
UPDATE categories SET vat_rate = 'standard' WHERE name IN ('Toiletries', 'Household');
UPDATE stores SET currency = 'EUR', vat_refund = true, vat_reduced = 7, vat_standard = 19, vat_minimum = 50.01 WHERE name = 'Kaufland';
-- Made up too, so that development needs no network: Frankfurter's rate replaces it unless ZETTELI_NO_FETCH is set.
INSERT INTO exchange_rates (currency, quote, rate, date) VALUES ('EUR', 'CHF', 0.94, current_date);
UPDATE products p SET package_amount = v.amount, package_unit = v.unit FROM (VALUES
    ('Red onions', 500, 'g'), ('Tomatoes', 1, 'kg'), ('Cucumber', 1, 'pc'), ('Chives', 25, 'g'), ('Crème fraîche', 200, 'g'),
    ('Mozzarella', 150, 'g'), ('Minced meat', 500, 'g'), ('Flour', 1, 'kg'), ('Oat drink', 1, 'l'), ('Dish soap', 500, 'ml'),
    ('Tea lights', 100, 'pc')) AS v(name, amount, unit)
WHERE p.name = v.name;
INSERT INTO prices (household_id, product_id, store_id, price, package_amount, package_unit, source, at)
SELECT 1, p.id, s.id, v.price, v.amount, v.unit, v.source, now() - v.days * interval '1 day' FROM (VALUES
    ('Red onions', 'Migros', 2.20, 500, 'g', 'trip', 6), ('Red onions', 'Coop', 2.50, 500, 'g', 'entered', 20),
    ('Tomatoes', 'Migros', 3.20, 1, 'kg', 'trip', 6), ('Tomatoes', 'Coop', 3.95, 1, 'kg', 'receipt', 9),
    ('Cucumber', 'Migros', 1.10, 1, 'pc', 'trip', 6), ('Chives', 'Migros', 2.10, 25, 'g', 'entered', 30),
    ('Crème fraîche', 'Migros', 2.80, 200, 'g', 'receipt', 58), ('Crème fraîche', 'Migros', 2.95, 200, 'g', 'receipt', 2),
    ('Crème fraîche', 'Coop', 2.60, 200, 'g', 'trip', 9), ('Crème fraîche', 'Kaufland', 2.35, 150, 'g', 'entered', 79),
    ('Mozzarella', 'Migros', 1.55, 150, 'g', 'trip', 6), ('Mozzarella', 'Coop', 1.60, 150, 'g', 'trip', 9),
    ('Minced meat', 'Migros', 7.50, 500, 'g', 'trip', 6), ('Minced meat', 'Coop', 8.40, 500, 'g', 'receipt', 9),
    ('Minced meat', 'Kaufland', 4.99, 500, 'g', 'entered', 79), ('Flour', 'Migros', 1.80, 1, 'kg', 'trip', 30),
    ('Flour', 'Kaufland', 0.79, 1, 'kg', 'entered', 79), ('Oat drink', 'Coop', 2.25, 1, 'l', 'trip', 9),
    ('Dish soap', 'Migros', 3.50, 500, 'ml', 'trip', 30), ('Dish soap', 'Coop', 3.20, 500, 'ml', 'trip', 9),
    ('Dish soap', 'Kaufland', 2.95, 500, 'ml', 'entered', 79), ('Tea lights', 'Ikea', 3.95, 100, 'pc', 'entered', 120))
    AS v(product, store, price, amount, unit, source, days)
JOIN products p ON p.name = v.product JOIN stores s ON s.name = v.store;

-- Recipes, made up, as if read from a recipe-book at recipes.example; the plan and what was cooked.
INSERT INTO recipe_sources (household_id, url, fetched_at) VALUES (1, 'https://recipes.example/', now());
INSERT INTO recipes (household_id, source_id, url, book, name, yield, portions, minutes, nutrition, ingredients)
SELECT 1, (SELECT id FROM recipe_sources), 'https://recipes.example/r/anna/' || v.slug, 'Anna''s recipes', v.name, v.yield, v.portions, v.minutes, v.nutrition::jsonb, v.ingredients
FROM (VALUES
    ('tarte-flambee', 'Tarte flambée', '4 tarts', 4, 45, '{"kcal": 790, "carbs": 52, "protein": 22, "fat": 54}',
     ARRAY['400g crème fraîche', '20g chives', '2 garlic cloves', '4 red onions', '200g mozzarella', '50g parmesan (optional)', 'salt', '250g flour', '125g water', '1 tbsp olive oil']),
    ('meat-pasties', 'Meat pasties', '4 portions', 4, 45, '{"kcal": 640}',
     ARRAY['500g minced meat', '2 onions', '1 pack puff pastry', '1 egg', 'salt', 'pepper']),
    ('paella', 'Paella', '4 portions', 4, 45, NULL,
     ARRAY['300g rice', '2 onions', '400g chicken', '1 bell pepper', '1l chicken stock', '1 pinch saffron']),
    ('coq-au-vin', 'Coq au Vin', '4 portions', 4, 120, NULL,
     ARRAY['1 chicken', '500ml red wine', '200g bacon', '250g mushrooms', '12 shallots']),
    ('pizza', 'Pizza', '2 trays', 2, 90, NULL, ARRAY['500g flour', '400g passata', '250g mozzarella'])
) AS v(slug, name, yield, portions, minutes, nutrition, ingredients);
UPDATE recipes SET steps = ARRAY['Heat the oven to 250 °C with the tray inside.', 'Slice the onions into thin rings. Stir salt into the crème fraîche.',
    'Roll out the dough, spread and top it.', 'Bake for 10 to 12 minutes, until the edge is brown. Scatter the chives over it.'] WHERE name = 'Tarte flambée';
INSERT INTO plan_entries (household_id, recipe_id, url, text, state, date, portions, added, created_at)
SELECT 1, (SELECT id FROM recipes WHERE name = v.recipe), v.url, v.text, v.state, current_date + v.days, v.portions, v.added, now() - v.age * interval '1 minute'
FROM (VALUES
    ('Tarte flambée', NULL, NULL, 'planned', 4, 4, 5, 5),
    ('Paella', NULL, NULL, 'planned', NULL, 4, 0, 4),
    ('Coq au Vin', NULL, NULL, 'idea', NULL, 4, 0, 3),
    (NULL, 'https://www.example.com/smash-burger', NULL, 'idea', NULL, NULL, 0, 2),
    (NULL, NULL, 'The curry from that Thai place', 'idea', NULL, NULL, 0, 1)
) AS v(recipe, url, text, state, days, portions, added, age);
UPDATE plan_entries e SET added_by = (SELECT id FROM users WHERE name = CASE WHEN e.text IS NULL THEN 'Anna' ELSE 'Ben' END) WHERE e.state = 'idea';
UPDATE list_items i SET plan = jsonb_build_array(jsonb_build_object('entry_id', e.id, 'amount', i.amount, 'unit', i.unit))
FROM products p, plan_entries e JOIN recipes r ON r.id = e.recipe_id
WHERE p.id = i.product_id AND r.name = 'Tarte flambée' AND p.name IN ('Crème fraîche', 'Red onions', 'Chives', 'Mozzarella');
INSERT INTO cooked (household_id, recipe_id, name, date)
SELECT 1, (SELECT id FROM recipes WHERE name = v.name), v.name, current_date - v.days
FROM (VALUES ('Pizza', 2), ('Beef Stroganoff', 8), ('Potato gratin', 15), ('Tarte flambée', 28), ('Tarte flambée', 70)) AS v(name, days);
INSERT INTO products (household_id, name, category_id, staple)
SELECT 1, v.name, c.id, true FROM (VALUES ('Olive oil', 'Pantry'), ('Salt', 'Pantry'), ('Garlic', 'Fruit & vegetables')) AS v(name, category) JOIN categories c ON c.name = v.category;
INSERT INTO ingredient_mappings (household_id, name, product_id)
SELECT 1, 'garlic cloves', id FROM products WHERE name = 'Garlic'
UNION ALL SELECT 1, 'water', NULL;
