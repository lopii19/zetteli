-- A stay lets guests into a household until its last day, such as friends on a holiday. Whoever opens its link, which
-- holds the token, types a name and is a guest. The token is kept as it is, so that an admin can show the link again.
CREATE TABLE stays (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    household_id bigint NOT NULL DEFAULT current_household() REFERENCES households ON DELETE CASCADE,
    name text NOT NULL CHECK (name <> '' AND length(name) <= 60),
    token text NOT NULL UNIQUE,
    -- In the household's time zone.
    last_day date NOT NULL,
    UNIQUE (household_id, id)
);

ALTER TABLE stays ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY household ON stays USING (
    household_id = (SELECT current_household()) OR (SELECT current_setting('ration.household', true)) = 'all');

-- A guest is a user without a login, a member of the stay's household. They go with their stay, and with them their
-- sessions and their membership.
ALTER TABLE users ADD COLUMN stay_id bigint REFERENCES stays ON DELETE CASCADE;

-- Who came by a stay's link is a member until the stay goes: its guests, and users who joined with their login.
ALTER TABLE household_members ADD COLUMN stay_id bigint,
    ADD FOREIGN KEY (household_id, stay_id) REFERENCES stays (household_id, id) ON DELETE CASCADE;
