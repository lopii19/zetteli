-- The colour a member sees a household in. Without one of their own they see the colour it was created with.
ALTER TABLE household_members ADD COLUMN accent text CHECK (accent ~ '^(yellow|orange|blue|purple|#[0-9a-f]{6})$');
