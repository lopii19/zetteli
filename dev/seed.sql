-- A made-up household for local development: `make dev` loads it into an empty database. Anna is the instance's and
-- the household's admin, Ben a member; each signs in with their name in lower case as password.
INSERT INTO users (subject, name, admin) VALUES ('local:anna', 'Anna', true), ('local:ben', 'Ben', false);
INSERT INTO households (name, currency, time_zone) VALUES ('Muster', 'CHF', 'Europe/Zurich');
INSERT INTO household_members SELECT 1, id, CASE name WHEN 'Anna' THEN 'admin' ELSE 'member' END FROM users;

INSERT INTO categories (household_id, name, position)
SELECT 1, name, ord FROM unnest(ARRAY['Obst & Gemüse', 'Brot & Backwaren', 'Milchprodukte & Eier', 'Fleisch & Fisch', 'Vorrat',
                                      'Tiefkühl', 'Getränke', 'Süsses & Snacks', 'Drogerie', 'Haushalt']) WITH ORDINALITY AS c(name, ord);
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
INSERT INTO product_stores (household_id, product_id, store_id)
SELECT 1, p.id, s.id FROM products p JOIN stores s ON (p.name, s.name) IN (('Haferdrink', 'Coop'), ('Teelichter', 'Ikea'));

INSERT INTO list_items (household_id, product_id, amount, unit, note, checked_at)
SELECT 1, p.id, i.amount, i.unit, i.note, CASE WHEN i.checked THEN now() END FROM (VALUES
    ('Zwiebeln rot', 4, 'pc', '', false), ('Tomaten', 1, 'kg', '', true), ('Gurke', 2, '', 'Nostrami', false), ('Schnittlauch', NULL, '', '', false),
    ('Crème fraîche', 400, 'g', '', false), ('Mozzarella', 200, 'g', '', false), ('Hackfleisch', 0.5, 'kg', '', false),
    ('Mehl', 1, 'kg', '', false), ('Haferdrink', 1, 'l', 'Barista', false), ('Abwaschmittel', NULL, '', '', false),
    ('Teelichter', 100, 'pc', '', false)) AS i(name, amount, unit, note, checked)
JOIN products p ON p.name = i.name;
