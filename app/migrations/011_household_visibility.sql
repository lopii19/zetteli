-- Any user creates households, so a name may repeat: a taken one would tell them that another household exists.
ALTER TABLE households DROP CONSTRAINT households_name_key;

-- An archived household is out of every member's list but its admins', who can bring it back. A hidden one is out of
-- that member's list only.
ALTER TABLE households ADD COLUMN archived boolean NOT NULL DEFAULT false;
ALTER TABLE household_members ADD COLUMN hidden boolean NOT NULL DEFAULT false;
