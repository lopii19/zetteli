-- The colour the app shows a household in, to every member: one of the app's accents or a colour of the household's
-- own. Its admins choose it.
ALTER TABLE households ADD COLUMN accent text NOT NULL DEFAULT 'yellow'
    CHECK (accent ~ '^(yellow|orange|blue|purple|#[0-9a-f]{6})$');

-- On which side the thumb finds the buttons goes with the user, to every device they sign in on.
ALTER TABLE users ADD COLUMN left_handed boolean NOT NULL DEFAULT false;
