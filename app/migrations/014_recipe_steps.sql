-- How a recipe is made, a step each, so that cooking needs neither its site nor a connection.
ALTER TABLE recipes ADD COLUMN steps text[] NOT NULL DEFAULT '{}';
