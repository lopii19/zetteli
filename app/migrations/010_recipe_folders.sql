-- The household's folders for its recipes. A recipe in a folder shows there instead of under its book; a refresh
-- from its site leaves the folder alone.
CREATE TABLE recipe_folders (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (name <> ''),
    versions jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (household_id, id)
);
CREATE UNIQUE INDEX recipe_folders_name ON recipe_folders (household_id, lower(name));

ALTER TABLE recipe_folders ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY household ON recipe_folders USING (
    household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all');

ALTER TABLE recipes ADD COLUMN folder_id uuid;
ALTER TABLE recipes ADD FOREIGN KEY (household_id, folder_id) REFERENCES recipe_folders ON DELETE SET NULL (folder_id);
