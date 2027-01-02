-- When a song was made a favorite; null when it isn't one. The Favorites collection shows the newest first.
ALTER TABLE tracks ADD COLUMN favorite_at INTEGER;
