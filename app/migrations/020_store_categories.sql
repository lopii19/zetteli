-- An aisle only one store has is a category of that store. When the store goes the category stays, as one of the
-- household's: products are in it.
ALTER TABLE categories ADD COLUMN store_id uuid;
ALTER TABLE categories ADD FOREIGN KEY (household_id, store_id) REFERENCES stores ON DELETE SET NULL (store_id);
