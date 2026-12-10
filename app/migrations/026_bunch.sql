-- An item's amount may count bunches: a bunch is a package of its product, which says what it holds, such as 30 g.
ALTER TABLE list_items DROP CONSTRAINT list_items_unit_check;
ALTER TABLE list_items ADD CONSTRAINT list_items_unit_check CHECK (unit IN ('', 'g', 'kg', 'ml', 'l', 'pc', 'bunch'));
