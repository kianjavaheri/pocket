-- Comments about the whole song instead of a moment in it (at_ms is 0 then).
ALTER TABLE notes ADD COLUMN general INTEGER NOT NULL DEFAULT 0;

-- Links: whether the page says which version it plays ("v2").
ALTER TABLE shares ADD COLUMN show_version INTEGER NOT NULL DEFAULT 0;
