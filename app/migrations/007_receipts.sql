-- Receipts: the digital receipts of Migros, Coop and Kaufland, read from their PDF. Each line is matched to a product,
-- a member confirms the matches, and the prices go into the store's prices. The PDF itself is not kept.
CREATE TABLE receipts (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    store_id uuid,
    chain text NOT NULL,
    at timestamptz NOT NULL,
    total numeric NOT NULL,
    currency text NOT NULL,
    -- [{text, quantity, weighed, total, product_id, by, ignored}]: by is memory, name, llm or member.
    lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
    state text NOT NULL DEFAULT 'review' CHECK (state IN ('review', 'done')),
    created_by bigint REFERENCES users ON DELETE SET NULL,
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, store_id) REFERENCES stores ON DELETE SET NULL (store_id)
);

-- Which product a receipt line means, remembered once a member confirmed it: each chain writes a product the same way
-- on every receipt. None: a line to ignore, such as a bottle deposit.
CREATE TABLE receipt_matches (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    text text NOT NULL CHECK (text <> ''),
    product_id uuid,
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id),
    FOREIGN KEY (household_id, product_id) REFERENCES products
);
CREATE UNIQUE INDEX receipt_matches_text ON receipt_matches (household_id, lower(text));

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['receipts', 'receipt_matches'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY household ON %I USING (
            household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all')$p$, t);
    END LOOP;
END $$;
