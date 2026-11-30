-- A category whose goods are usually at home, such as the pantry: a recipe's ingredients from it start unchecked, as
-- a staple product's do.
ALTER TABLE categories ADD COLUMN staple boolean NOT NULL DEFAULT false;

-- Every household's pantry so far, sent to its phones as a change.
SELECT set_config('ration.household', 'all', true);
WITH pantry AS (UPDATE categories SET staple = true WHERE name IN ('Vorrat', 'Pantry') RETURNING household_id, id),
next AS (UPDATE households SET seq = seq + 1 WHERE id IN (SELECT household_id FROM pantry) RETURNING id, seq)
INSERT INTO changes (household_id, entity, entity_id, seq)
SELECT p.household_id, 'categories', p.id, n.seq FROM pantry p JOIN next n ON n.id = p.household_id
ON CONFLICT (household_id, entity, entity_id) DO UPDATE SET seq = EXCLUDED.seq, deleted = false;
SELECT set_config('ration.household', '', true);
