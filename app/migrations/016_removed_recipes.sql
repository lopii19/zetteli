-- A recipe of a recipe site that the household removed: its address is remembered, so that reading the site again does
-- not bring it back. A member who adds it by its link again takes it off this list, and it goes with its site.
CREATE TABLE removed_recipes (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    source_id uuid NOT NULL,
    url text NOT NULL,
    PRIMARY KEY (household_id, url),
    FOREIGN KEY (household_id, source_id) REFERENCES recipe_sources ON DELETE CASCADE
);

ALTER TABLE removed_recipes ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY household ON removed_recipes USING (
    household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all');
