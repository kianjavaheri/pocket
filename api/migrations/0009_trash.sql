-- Recently deleted. A deleted song (with its stems) or version leaves its own tables and waits here,
-- as the rows it was made of, so nothing else has to know about it. The audio stays in R2 until the
-- entry expires or is emptied. `id` is the id of the song or version.
CREATE TABLE trash (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('track', 'version')),
  title      TEXT NOT NULL,
  data       TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  deleted_at INTEGER NOT NULL
);
CREATE INDEX trash_user ON trash(user_id, deleted_at);
