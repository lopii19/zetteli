-- The household's note on a plan entry that is a link or free text; a recipe's entry shows the recipe's note instead.
ALTER TABLE plan_entries ADD COLUMN note text NOT NULL DEFAULT '';
