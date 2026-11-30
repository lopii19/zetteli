-- A login. One from single sign-on has the provider's subject; a local user's subject is 'local:' and their name in
-- lower case, and they have a password, a PBKDF2 hash with its salt. An inactive user cannot sign in; failures and
-- locked_until slow down guessing a password. language is the one the user picked, or NULL to follow the browser.
CREATE TABLE users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject text NOT NULL UNIQUE,
    name text NOT NULL,
    email text NOT NULL DEFAULT '',
    -- Creates households and appoints their admins, and manages the logins of an instance with local users. It gives
    -- no sight of a household's data.
    admin boolean NOT NULL DEFAULT false,
    language text,
    password bytea,
    salt bytea,
    active boolean NOT NULL DEFAULT true,
    failures int NOT NULL DEFAULT 0,
    locked_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

-- Browsers that have signed in as a local user before. The lockout after wrong passwords does not apply to them, so
-- that guessing at a name cannot keep its owner out; their own wrong passwords count here instead.
CREATE TABLE devices (
    token_hash bytea PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    failures int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- The code that creating the first user of an instance with local users asks for. It is stored, so that every
-- replica logs and accepts the same one, and deleted with the first user's creation, which only one request can win.
CREATE TABLE setup (
    code text NOT NULL,
    only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one)
);
