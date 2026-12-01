-- A phone may edit any recipe. One fetched from a site that a phone edited keeps its address, so that its recipe-book
-- does not add it a second time, but no refresh overwrites it again.
ALTER TABLE recipes ADD COLUMN edited boolean NOT NULL DEFAULT false;

-- There are no lists any more: a list is a recipe without portions.
ALTER TABLE recipes DROP COLUMN kind;
