-- A household that does not follow prices shows none, nor what anything costs; one that follows none at a store shows
-- none in that store's view and leaves the store's prices out elsewhere. What was recorded stays.
ALTER TABLE households ADD COLUMN prices boolean NOT NULL DEFAULT true;
ALTER TABLE stores ADD COLUMN prices boolean NOT NULL DEFAULT true;
