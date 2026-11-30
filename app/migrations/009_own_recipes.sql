-- A household's own recipes and lists: written on its phones, so without an address to fetch. A list's lines go
-- onto the shopping list as they are, without portions or a plan.
ALTER TABLE recipes ALTER COLUMN url DROP NOT NULL;
ALTER TABLE recipes ADD COLUMN kind text NOT NULL DEFAULT 'recipe' CHECK (kind IN ('recipe', 'list'));

-- The household's note on a recipe, its own or one from a site, which a refresh from the site leaves alone.
ALTER TABLE recipes ADD COLUMN note text NOT NULL DEFAULT '';
