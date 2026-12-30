-- Comments that listeners leave on shared links: the owner has seen them up to here, on any device.
ALTER TABLE users ADD COLUMN comments_seen_at INTEGER NOT NULL DEFAULT 0;
-- The ones from before this aren't news.
UPDATE users SET comments_seen_at = unixepoch() * 1000;
