-- A product sold loose has no package to round up to: an amount of it costs its share of the price per kilogram or
-- litre.
ALTER TABLE products ADD COLUMN loose boolean NOT NULL DEFAULT false;

-- What a saved receipt weighed, and has no package of its own by weight, is loose. The trigger tells the phones.
SELECT set_config('ration.household', 'all', true);
UPDATE products p SET loose = true
WHERE (p.package_amount IS NULL OR p.package_unit NOT IN ('g', 'kg')) AND EXISTS (
    SELECT FROM receipts r, jsonb_array_elements(r.lines) l
    WHERE r.household_id = p.household_id AND r.state = 'done' AND l->>'product_id' = p.id::text
      AND (l->>'weighed')::boolean AND NOT coalesce((l->>'ignored')::boolean, false)
      AND coalesce(nullif(l->>'unit', ''), 'kg') <> 'pc');
SELECT set_config('ration.household', '', true);
