-- A household's own units for the amounts on its list, such as "Dose" or "6er". One counts packages of its product,
-- as a bunch does, unless it says what it holds: a "6er" six pieces.
CREATE TABLE units (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (name <> '' AND length(name) <= 20),
    package_amount numeric CHECK (package_amount > 0),
    package_unit text NOT NULL DEFAULT '' CHECK (package_unit IN ('', 'g', 'kg', 'ml', 'l', 'pc')),
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id)
);
CREATE UNIQUE INDEX units_name ON units (household_id, lower(name));

ALTER TABLE units ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY household ON units USING (
    household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all');
CREATE TRIGGER log_change AFTER INSERT OR UPDATE OR DELETE ON units FOR EACH ROW EXECUTE FUNCTION log_change('units');

-- An item's unit is one of the app's or the name of one of the household's own, which it keeps when that unit is
-- renamed or deleted.
ALTER TABLE list_items DROP CONSTRAINT list_items_unit_check;
ALTER TABLE list_items ADD CONSTRAINT list_items_unit_check CHECK (length(unit) <= 20);
