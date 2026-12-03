-- The colour the others see a user in, on the list of members and on their ideas in the plan: one of the app's accents
-- or a colour of their own. Without one they get one of four, by their place among the household's members.
ALTER TABLE users ADD COLUMN colour text CHECK (colour ~ '^(yellow|orange|blue|purple|#[0-9a-f]{6})$');
