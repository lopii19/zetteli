-- The household's categories a store does not have, such as all but household goods at Ikea: its view leaves out the
-- items in them, but for products bought at that store in particular.
ALTER TABLE stores ADD COLUMN hidden_categories uuid[] NOT NULL DEFAULT '{}';
