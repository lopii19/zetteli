-- The photo of a recipe whose page is read once, such as a TikTok video's: the address of that photo stops working
-- after two days, so the server keeps the photo itself. Apart from the recipe, which phones copy whole.
CREATE TABLE recipe_photos (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    recipe_id uuid NOT NULL,
    photo bytea NOT NULL,
    PRIMARY KEY (household_id, recipe_id),
    FOREIGN KEY (household_id, recipe_id) REFERENCES recipes ON DELETE CASCADE
);

ALTER TABLE recipe_photos ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY household ON recipe_photos USING (
    household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all');
