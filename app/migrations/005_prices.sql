-- Prices: what a product cost at a store, in the store's currency and with VAT, which phones compare at today's rate
-- and, for a store abroad with a VAT refund, without VAT. See docs/domain-model.md §Prices.

-- A store without a currency has the household's. A VAT refund needs the two rates, in percent, and the minimum a
-- receipt needs, in the store's currency.
ALTER TABLE stores
    ADD COLUMN currency text CHECK (currency ~ '^[A-Z]{3}$'),
    ADD COLUMN vat_refund boolean NOT NULL DEFAULT false,
    ADD COLUMN vat_reduced numeric CHECK (vat_reduced >= 0),
    ADD COLUMN vat_standard numeric CHECK (vat_standard >= 0),
    ADD COLUMN vat_minimum numeric CHECK (vat_minimum >= 0);

ALTER TABLE categories ADD COLUMN vat_rate text NOT NULL DEFAULT 'reduced' CHECK (vat_rate IN ('reduced', 'standard'));
UPDATE categories SET vat_rate = 'standard' WHERE name IN ('Drogerie', 'Haushalt', 'Toiletries', 'Household');

-- The usual package, which unit prices and the number of packages to buy are reckoned in, and the VAT rate where it
-- differs from the category's.
ALTER TABLE products
    ADD COLUMN package_amount numeric CHECK (package_amount > 0),
    ADD COLUMN package_unit text NOT NULL DEFAULT '' CHECK (package_unit IN ('', 'g', 'kg', 'ml', 'l', 'pc')),
    ADD COLUMN vat_rate text CHECK (vat_rate IN ('reduced', 'standard'));

-- A price as it stood on the shelf or the receipt, for the package it was for. Entered while shopping, recorded with a
-- trip for the store an item was checked off in, or read from a receipt.
CREATE TABLE prices (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    product_id uuid NOT NULL,
    store_id uuid NOT NULL,
    price numeric NOT NULL CHECK (price >= 0),
    package_amount numeric NOT NULL CHECK (package_amount > 0),
    package_unit text NOT NULL CHECK (package_unit IN ('g', 'kg', 'ml', 'l', 'pc')),
    source text NOT NULL CHECK (source IN ('entered', 'trip', 'receipt')),
    at timestamptz NOT NULL,
    created_by bigint REFERENCES users ON DELETE SET NULL,
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, product_id) REFERENCES products,
    FOREIGN KEY (household_id, store_id) REFERENCES stores
);

-- One shopping trip: what was bought where, with the price shown, ended by "Done shopping" or the morning cleanup.
-- A trip keeps its items when its store is deleted.
CREATE TABLE trips (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    store_id uuid,
    at timestamptz NOT NULL,
    by bigint REFERENCES users ON DELETE SET NULL,
    -- [{product_id, amount, unit, price, currency}]
    items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, store_id) REFERENCES stores
);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['prices', 'trips'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY household ON %I USING (
            household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all')$p$, t);
    END LOOP;
END $$;

-- The latest reference rate from Frankfurter: so many of quote for one of currency. Rates belong to no household.
CREATE TABLE exchange_rates (
    currency text NOT NULL,
    quote text NOT NULL,
    rate numeric NOT NULL CHECK (rate > 0),
    date date NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (currency, quote)
);
