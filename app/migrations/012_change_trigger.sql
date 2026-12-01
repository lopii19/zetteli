-- Every write to a synced table logs itself and tells the phones, so no code has to remember to.

-- touch logs a change of an entity with the household's next number. The update locks the household's row, so the
-- numbers are committed in order. A household that is being deleted has no row left and logs nothing.
CREATE FUNCTION touch(household bigint, entity text, entity_id uuid, deleted boolean) RETURNS void LANGUAGE sql AS $$
    WITH next AS (UPDATE households SET seq = seq + 1 WHERE id = household RETURNING seq)
    INSERT INTO changes (household_id, entity, entity_id, seq, deleted) SELECT household, entity, entity_id, seq, deleted FROM next
    ON CONFLICT (household_id, entity, entity_id) DO UPDATE SET seq = EXCLUDED.seq, deleted = EXCLUDED.deleted;
    SELECT pg_notify('ration', household::text);
$$;

CREATE FUNCTION log_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM touch(OLD.household_id, TG_ARGV[0], OLD.id, true);
    ELSE
        PERFORM touch(NEW.household_id, TG_ARGV[0], NEW.id, false);
    END IF;
    RETURN NULL;
END $$;

-- The table of each entity, by the name phones know it under.
DO $$
DECLARE
    e text[];
BEGIN
    FOREACH e SLICE 1 IN ARRAY ARRAY[
        ['stores', 'stores'], ['categories', 'categories'], ['products', 'products'], ['list_items', 'items'], ['prices', 'prices'],
        ['trips', 'trips'], ['recipe_sources', 'sources'], ['recipe_folders', 'folders'], ['recipes', 'recipes'],
        ['plan_entries', 'plan_entries'], ['cooked', 'cooked'], ['receipts', 'receipts'], ['receipt_matches', 'receipt_matches'],
        ['ingredient_mappings', 'ingredient_mappings']] LOOP
        EXECUTE format('CREATE TRIGGER log_change AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION log_change(%L)', e[1], e[2]);
    END LOOP;
END $$;

-- What goes with a product, a store or a recipe goes by its foreign key, and the trigger logs it.
ALTER TABLE prices
    DROP CONSTRAINT prices_household_id_product_id_fkey, DROP CONSTRAINT prices_household_id_store_id_fkey,
    ADD FOREIGN KEY (household_id, product_id) REFERENCES products ON DELETE CASCADE,
    ADD FOREIGN KEY (household_id, store_id) REFERENCES stores ON DELETE CASCADE;
ALTER TABLE ingredient_mappings
    DROP CONSTRAINT ingredient_mappings_household_id_product_id_fkey,
    ADD FOREIGN KEY (household_id, product_id) REFERENCES products ON DELETE CASCADE;
ALTER TABLE receipt_matches
    DROP CONSTRAINT receipt_matches_household_id_product_id_fkey,
    ADD FOREIGN KEY (household_id, product_id) REFERENCES products ON DELETE CASCADE;
ALTER TABLE trips
    DROP CONSTRAINT trips_household_id_store_id_fkey,
    ADD FOREIGN KEY (household_id, store_id) REFERENCES stores ON DELETE SET NULL (store_id);
ALTER TABLE cooked
    DROP CONSTRAINT cooked_household_id_recipe_id_fkey,
    ADD FOREIGN KEY (household_id, recipe_id) REFERENCES recipes ON DELETE SET NULL (recipe_id);
