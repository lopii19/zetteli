-- What a household buys, where, and what is on its list. Each table belongs to a household as described in
-- 002_households.sql. IDs are UUIDs, so that a phone can create a row while offline.

CREATE TABLE stores (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (name <> ''),
    -- The order of the store buttons above the list.
    position int NOT NULL DEFAULT 0,
    -- The categories in the order of the store's aisles. Categories missing from it follow in the household's order.
    category_order uuid[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id)
);
CREATE UNIQUE INDEX stores_name ON stores (household_id, lower(name));

CREATE TABLE categories (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (name <> ''),
    -- The household's order, for the "All" view and the stores whose order leaves the category out.
    position int NOT NULL DEFAULT 0,
    PRIMARY KEY (household_id, id)
);
CREATE UNIQUE INDEX categories_name ON categories (household_id, lower(name));

CREATE TABLE products (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (name <> ''),
    category_id uuid NOT NULL,
    -- How often it was put on the list, so that adding offers the usual products first.
    added int NOT NULL DEFAULT 0,
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, category_id) REFERENCES categories
);
CREATE UNIQUE INDEX products_name ON products (household_id, lower(name));

-- The stores a product is bought at. A product without any is bought anywhere.
CREATE TABLE product_stores (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    product_id uuid NOT NULL,
    store_id uuid NOT NULL,
    PRIMARY KEY (household_id, product_id, store_id),
    FOREIGN KEY (household_id, product_id) REFERENCES products ON DELETE CASCADE,
    FOREIGN KEY (household_id, store_id) REFERENCES stores ON DELETE CASCADE
);

-- The list holds a product once. A checked item stays until "Done shopping" or the morning cleanup takes it.
CREATE TABLE list_items (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    product_id uuid NOT NULL,
    amount numeric CHECK (amount > 0),
    -- pc is pieces.
    unit text NOT NULL DEFAULT '' CHECK (unit IN ('', 'g', 'kg', 'ml', 'l', 'pc')),
    note text NOT NULL DEFAULT '',
    checked_at timestamptz,
    checked_by bigint REFERENCES users ON DELETE SET NULL,
    -- The store whose view it was checked off in, none for the "All" view.
    checked_store_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (household_id, id),
    UNIQUE (household_id, product_id),
    FOREIGN KEY (household_id, product_id) REFERENCES products ON DELETE CASCADE,
    FOREIGN KEY (household_id, checked_store_id) REFERENCES stores ON DELETE SET NULL (checked_store_id)
);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['stores', 'categories', 'products', 'product_stores', 'list_items'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY household ON %I USING (
            household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all')$p$, t);
    END LOOP;
END $$;
