-- Who put an entry into the plan, which the plan shows on an idea.
ALTER TABLE plan_entries ADD COLUMN added_by bigint REFERENCES users ON DELETE SET NULL;
