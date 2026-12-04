-- What one piece of a product weighs, so a recipe's pieces cost what a price per kilogram says, and its grams what a
-- price per piece says.
ALTER TABLE products ADD COLUMN piece_grams numeric CHECK (piece_grams > 0);
