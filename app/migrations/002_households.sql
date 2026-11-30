-- Households and their members. Row-level security keeps households apart: every row of a household carries its
-- household_id, and a connection sees only the rows of the household set for it in ration.household, which the app
-- sets on every connection it takes (see newDB). Without one it sees none; 'all' is for the app's own work across
-- households: migrations, finding a user's households and the instance's administration.
CREATE TABLE households (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name <> ''),
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    -- Where the morning cleanup's 04:00 is.
    time_zone text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION current_household() RETURNS bigint LANGUAGE sql STABLE AS $$
    SELECT NULLIF(NULLIF(current_setting('ration.household', true), ''), 'all')::bigint
$$;

-- Every member can do everything in the household but manage its members, which its admins do.
CREATE TABLE household_members (
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('admin', 'member')),
    PRIMARY KEY (household_id, user_id)
);

-- Every table of a household gets this policy, and every reference inside a household is a composite key with
-- household_id: foreign keys are checked without row-level security, so an ID of another household would be taken.
ALTER TABLE household_members ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY household ON household_members USING (
    household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all');
