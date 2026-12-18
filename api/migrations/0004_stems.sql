-- Stems: a track can belong to a song ("chowa_8 drums" → stem "drums" of "chowa").
ALTER TABLE tracks ADD COLUMN parent_id TEXT REFERENCES tracks(id) ON DELETE CASCADE;
-- An upload that might be a stem waits here until the owner confirms or dismisses it.
ALTER TABLE tracks ADD COLUMN suggested_parent_id TEXT;
-- The owner said "this is its own song": automatic stem filing leaves it alone.
ALTER TABLE tracks ADD COLUMN stem_lock INTEGER NOT NULL DEFAULT 0;
CREATE INDEX tracks_parent ON tracks(parent_id);

-- One-time regroup of libraries uploaded before stems existed.
ALTER TABLE users ADD COLUMN regrouped_at INTEGER;
