-- A made-up household for local development: `make dev` loads it into an empty database. Anna is the instance's and
-- the household's admin, Ben a member; each signs in with their name in lower case as password.
INSERT INTO users (subject, name, admin) VALUES ('local:anna', 'Anna', true), ('local:ben', 'Ben', false);
INSERT INTO households (name, currency, time_zone) VALUES ('Muster', 'CHF', 'Europe/Zurich');
INSERT INTO household_members SELECT 1, id, CASE name WHEN 'Anna' THEN 'admin' ELSE 'member' END FROM users;

INSERT INTO categories (household_id, name, position)
SELECT 1, name, ord FROM unnest(ARRAY['Obst & Gemüse', 'Brot & Backwaren', 'Milchprodukte & Eier', 'Fleisch & Fisch', 'Vorrat',
                                      'Tiefkühl', 'Getränke', 'Süsses & Snacks', 'Drogerie', 'Haushalt']) WITH ORDINALITY AS c(name, ord);
UPDATE categories SET staple = true WHERE name = 'Vorrat';
INSERT INTO stores (household_id, name, position) VALUES (1, 'Migros', 1), (1, 'Coop', 2), (1, 'Kaufland', 3), (1, 'Ikea', 4);
UPDATE stores SET category_order = ARRAY(
    SELECT c.id FROM unnest(ARRAY['Haushalt', 'Vorrat', 'Getränke']) WITH ORDINALITY AS o(name, ord) JOIN categories c ON c.name = o.name ORDER BY o.ord)
WHERE name = 'Ikea';
UPDATE stores SET category_order = ARRAY(
    SELECT c.id FROM unnest(ARRAY['Obst & Gemüse', 'Milchprodukte & Eier', 'Fleisch & Fisch', 'Brot & Backwaren']) WITH ORDINALITY AS o(name, ord)
    JOIN categories c ON c.name = o.name ORDER BY o.ord)
WHERE name = 'Coop';

INSERT INTO products (household_id, name, category_id, added)
SELECT 1, p.name, c.id, p.added FROM (VALUES
    ('Zwiebeln rot', 'Obst & Gemüse', 6), ('Tomaten', 'Obst & Gemüse', 9), ('Gurke', 'Obst & Gemüse', 7), ('Schnittlauch', 'Obst & Gemüse', 2),
    ('Zitronen', 'Obst & Gemüse', 5), ('Zwiebeln', 'Obst & Gemüse', 8), ('Crème fraîche', 'Milchprodukte & Eier', 3),
    ('Mozzarella', 'Milchprodukte & Eier', 4), ('Milch', 'Milchprodukte & Eier', 12), ('Eier', 'Milchprodukte & Eier', 10),
    ('Hackfleisch', 'Fleisch & Fisch', 3), ('Toastbrot', 'Brot & Backwaren', 6), ('Mehl', 'Vorrat', 2), ('Haferdrink', 'Getränke', 5),
    ('Abwaschmittel', 'Haushalt', 1), ('Teelichter', 'Haushalt', 1)) AS p(name, category, added)
JOIN categories c ON c.name = p.category;
UPDATE products p SET store_ids = ARRAY[s.id] FROM stores s WHERE (p.name, s.name) IN (('Haferdrink', 'Coop'), ('Teelichter', 'Ikea'));

INSERT INTO list_items (household_id, product_id, amount, unit, note, checked_at)
SELECT 1, p.id, i.amount, i.unit, i.note, CASE WHEN i.checked THEN now() END FROM (VALUES
    ('Zwiebeln rot', 4, 'pc', '', false), ('Tomaten', 1, 'kg', '', true), ('Gurke', 2, '', 'Nostrami', false), ('Schnittlauch', NULL, '', '', false),
    ('Crème fraîche', 400, 'g', '', false), ('Mozzarella', 200, 'g', '', false), ('Hackfleisch', 0.5, 'kg', '', false),
    ('Mehl', 1, 'kg', '', false), ('Haferdrink', 1, 'l', 'Barista', false), ('Abwaschmittel', NULL, '', '', false),
    ('Teelichter', 100, 'pc', '', false)) AS i(name, amount, unit, note, checked)
JOIN products p ON p.name = i.name;

-- Prices, made up. Kaufland is in Germany: EUR, with the VAT refund.
UPDATE categories SET vat_rate = 'standard' WHERE name IN ('Drogerie', 'Haushalt');
UPDATE stores SET currency = 'EUR', vat_refund = true, vat_reduced = 7, vat_standard = 19, vat_minimum = 50.01 WHERE name = 'Kaufland';
-- Made up too, so that development needs no network: Frankfurter's rate replaces it unless RATION_NO_FETCH is set.
INSERT INTO exchange_rates (currency, quote, rate, date) VALUES ('EUR', 'CHF', 0.94, current_date);
UPDATE products p SET package_amount = v.amount, package_unit = v.unit FROM (VALUES
    ('Zwiebeln rot', 500, 'g'), ('Tomaten', 1, 'kg'), ('Gurke', 1, 'pc'), ('Schnittlauch', 25, 'g'), ('Crème fraîche', 200, 'g'),
    ('Mozzarella', 150, 'g'), ('Hackfleisch', 500, 'g'), ('Mehl', 1, 'kg'), ('Haferdrink', 1, 'l'), ('Abwaschmittel', 500, 'ml'),
    ('Teelichter', 100, 'pc')) AS v(name, amount, unit)
WHERE p.name = v.name;
INSERT INTO prices (household_id, product_id, store_id, price, package_amount, package_unit, source, at)
SELECT 1, p.id, s.id, v.price, v.amount, v.unit, v.source, now() - v.days * interval '1 day' FROM (VALUES
    ('Zwiebeln rot', 'Migros', 2.20, 500, 'g', 'trip', 6), ('Zwiebeln rot', 'Coop', 2.50, 500, 'g', 'entered', 20),
    ('Tomaten', 'Migros', 3.20, 1, 'kg', 'trip', 6), ('Tomaten', 'Coop', 3.95, 1, 'kg', 'receipt', 9),
    ('Gurke', 'Migros', 1.10, 1, 'pc', 'trip', 6), ('Schnittlauch', 'Migros', 2.10, 25, 'g', 'entered', 30),
    ('Crème fraîche', 'Migros', 2.80, 200, 'g', 'receipt', 58), ('Crème fraîche', 'Migros', 2.95, 200, 'g', 'receipt', 2),
    ('Crème fraîche', 'Coop', 2.60, 200, 'g', 'trip', 9), ('Crème fraîche', 'Kaufland', 2.35, 150, 'g', 'entered', 79),
    ('Mozzarella', 'Migros', 1.55, 150, 'g', 'trip', 6), ('Mozzarella', 'Coop', 1.60, 150, 'g', 'trip', 9),
    ('Hackfleisch', 'Migros', 7.50, 500, 'g', 'trip', 6), ('Hackfleisch', 'Coop', 8.40, 500, 'g', 'receipt', 9),
    ('Hackfleisch', 'Kaufland', 4.99, 500, 'g', 'entered', 79), ('Mehl', 'Migros', 1.80, 1, 'kg', 'trip', 30),
    ('Mehl', 'Kaufland', 0.79, 1, 'kg', 'entered', 79), ('Haferdrink', 'Coop', 2.25, 1, 'l', 'trip', 9),
    ('Abwaschmittel', 'Migros', 3.50, 500, 'ml', 'trip', 30), ('Abwaschmittel', 'Coop', 3.20, 500, 'ml', 'trip', 9),
    ('Abwaschmittel', 'Kaufland', 2.95, 500, 'ml', 'entered', 79), ('Teelichter', 'Ikea', 3.95, 100, 'pc', 'entered', 120))
    AS v(product, store, price, amount, unit, source, days)
JOIN products p ON p.name = v.product JOIN stores s ON s.name = v.store;

-- Recipes, made up, as if read from a recipe-book at recipes.example; the plan and what was cooked.
INSERT INTO recipe_sources (household_id, url, fetched_at) VALUES (1, 'https://recipes.example/', now());
INSERT INTO recipes (household_id, source_id, url, book, name, yield, portions, minutes, nutrition, ingredients)
SELECT 1, (SELECT id FROM recipe_sources), 'https://recipes.example/r/anna/' || v.slug, 'Annas Rezepte', v.name, v.yield, v.portions, v.minutes, v.nutrition::jsonb, v.ingredients
FROM (VALUES
    ('Flammkuchen', 'Flammkuchen', '4 Flammkuchen', 4, 45, '{"kcal": 790, "carbs": 52, "protein": 22, "fat": 54}',
     ARRAY['400g Crème fraîche', '20g Schnittlauch', '2 Knoblauchzehen', '4 Zwiebeln rot', '200g Mozzarella', '50g Parmesan (optional)', 'Salz', '250g Mehl', '125g Wasser', '1EL Olivenöl']),
    ('Hacktaeschli', 'Hacktäschli', '4 Portionen', 4, 45, '{"kcal": 640}',
     ARRAY['500g Hackfleisch', '2 Zwiebeln', '1 Packung Blätterteig', '1 Ei', 'Salz', 'Pfeffer']),
    ('Paella', 'Paella', '4 Portionen', 4, 45, NULL,
     ARRAY['300g Reis', '1 Zwiebel', '400g Poulet', '1 Peperoni', '1l Hühnerbouillon', '1 Prise Safran']),
    ('Coq-au-Vin', 'Coq au Vin', '4 Portionen', 4, 120, NULL,
     ARRAY['1 Poulet', '500ml Rotwein', '200g Speck', '250g Champignons', '12 Perlzwiebeln']),
    ('Pizza', 'Pizza', '2 Bleche', 2, 90, NULL, ARRAY['500g Mehl', '400g Pelati', '250g Mozzarella'])
) AS v(slug, name, yield, portions, minutes, nutrition, ingredients);
UPDATE recipes SET steps = ARRAY['Ofen auf 250 °C vorheizen, das Blech mit aufheizen.', 'Zwiebeln in feine Ringe schneiden. Crème fraîche mit Salz verrühren.',
    'Teig ausrollen, bestreichen und belegen.', '10 bis 12 Minuten backen, bis der Rand braun ist. Schnittlauch darüber.'] WHERE name = 'Flammkuchen';
INSERT INTO plan_entries (household_id, recipe_id, url, text, state, date, portions, added, created_at)
SELECT 1, (SELECT id FROM recipes WHERE name = v.recipe), v.url, v.text, v.state, current_date + v.days, v.portions, v.added, now() - v.age * interval '1 minute'
FROM (VALUES
    ('Flammkuchen', NULL, NULL, 'planned', 4, 4, 5, 5),
    ('Paella', NULL, NULL, 'planned', NULL, 4, 0, 4),
    ('Coq au Vin', NULL, NULL, 'idea', NULL, 4, 0, 3),
    (NULL, 'https://www.example.com/smash-burger', NULL, 'idea', NULL, NULL, 0, 2),
    (NULL, NULL, 'Das Curry aus dem Thai-Restaurant', 'idea', NULL, NULL, 0, 1)
) AS v(recipe, url, text, state, days, portions, added, age);
UPDATE plan_entries e SET added_by = (SELECT id FROM users WHERE name = CASE WHEN e.text IS NULL THEN 'Anna' ELSE 'Ben' END) WHERE e.state = 'idea';
UPDATE list_items i SET plan = jsonb_build_array(jsonb_build_object('entry_id', e.id, 'amount', i.amount, 'unit', i.unit))
FROM products p, plan_entries e JOIN recipes r ON r.id = e.recipe_id
WHERE p.id = i.product_id AND r.name = 'Flammkuchen' AND p.name IN ('Crème fraîche', 'Zwiebeln rot', 'Schnittlauch', 'Mozzarella');
INSERT INTO cooked (household_id, recipe_id, name, date)
SELECT 1, (SELECT id FROM recipes WHERE name = v.name), v.name, current_date - v.days
FROM (VALUES ('Pizza', 2), ('Beef Stroganoff', 8), ('Kartoffelgratin', 15), ('Flammkuchen', 28), ('Flammkuchen', 70)) AS v(name, days);
INSERT INTO products (household_id, name, category_id, staple)
SELECT 1, v.name, c.id, true FROM (VALUES ('Olivenöl', 'Vorrat'), ('Salz', 'Vorrat'), ('Knoblauch', 'Obst & Gemüse')) AS v(name, category) JOIN categories c ON c.name = v.category;
INSERT INTO ingredient_mappings (household_id, name, product_id)
SELECT 1, 'knoblauchzehen', id FROM products WHERE name = 'Knoblauch'
UNION ALL SELECT 1, 'wasser', NULL;
