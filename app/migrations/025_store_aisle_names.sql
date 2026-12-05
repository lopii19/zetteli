-- The household's categories have a name each, and so do the aisles of one store; an aisle of a store may have the
-- name of a category or of another store's aisle.
DROP INDEX categories_name;
CREATE UNIQUE INDEX categories_name ON categories (household_id, store_id, lower(name)) NULLS NOT DISTINCT;
