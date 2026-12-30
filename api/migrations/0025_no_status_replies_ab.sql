-- Songs that have no status: not everything in a library is the owner's own work. (The status column's CHECK only knows
-- the five, and stays as it was underneath.)
ALTER TABLE tracks ADD COLUMN no_status INTEGER NOT NULL DEFAULT 0;

-- Answers to comments, one level deep.
ALTER TABLE notes ADD COLUMN parent_id TEXT;
CREATE INDEX notes_parent ON notes(parent_id) WHERE parent_id IS NOT NULL;

-- Links: whether people see the owner's own comments, and the two versions an A/B link compares.
ALTER TABLE shares ADD COLUMN show_notes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shares ADD COLUMN ab_a TEXT;
ALTER TABLE shares ADD COLUMN ab_b TEXT;
