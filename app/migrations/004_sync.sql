-- Phones change the list offline and send each change as an operation; sync.go applies them. Every field remembers
-- when it was last written by the phone's clock, so the later write wins per field, and every change is logged with the
-- household's sequence number, so a phone can ask for what changed since the last number it has.

-- A product's stores are a field like its name, so that two phones changing them merge like any other field.
ALTER TABLE products ADD COLUMN store_ids uuid[] NOT NULL DEFAULT '{}';
UPDATE products p SET store_ids = ARRAY(SELECT s.store_id FROM product_stores s WHERE s.household_id = p.household_id AND s.product_id = p.id);
DROP TABLE product_stores;

-- Field name → the phone's time of its last write, in milliseconds since 1970.
ALTER TABLE stores ADD COLUMN versions jsonb NOT NULL DEFAULT '{}';
ALTER TABLE categories ADD COLUMN versions jsonb NOT NULL DEFAULT '{}';
ALTER TABLE products ADD COLUMN versions jsonb NOT NULL DEFAULT '{}';
ALTER TABLE list_items ADD COLUMN versions jsonb NOT NULL DEFAULT '{}';

-- The number of the household's last change. Writing a change locks the household's row, so the numbers are
-- committed in order and a phone that has seen one has seen every change before it.
ALTER TABLE households ADD COLUMN seq bigint NOT NULL DEFAULT 0;

-- The last change of each entity, with deleted set once it is gone: a deletion wins over any later edit.
CREATE TABLE changes (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    entity text NOT NULL,
    entity_id uuid NOT NULL,
    seq bigint NOT NULL,
    deleted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (household_id, entity, entity_id)
);
CREATE INDEX changes_seq ON changes (household_id, seq);

-- Operations already applied, so that one sent again does nothing.
CREATE TABLE applied_ops (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (household_id, id)
);

-- A row two phones created offline is kept once: the second ID stands for the first from then on.
CREATE TABLE aliases (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    entity text NOT NULL,
    from_id uuid NOT NULL,
    to_id uuid NOT NULL,
    PRIMARY KEY (household_id, entity, from_id)
);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['changes', 'applied_ops', 'aliases'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$CREATE POLICY household ON %I USING (
            household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all')$p$, t);
    END LOOP;
END $$;
