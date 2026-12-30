-- Projects of the editor, the same on every device. `data` is the whole project, `sources` which files its clips need:
-- [{"id": "...", "version": "..."}], where a version is a song in the library (nothing is stored twice for those).
CREATE TABLE projects (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  -- Goes up with every change. A device that changed an older one keeps its own as a copy.
  rev        INTEGER NOT NULL,
  -- Says which state this is, so a device whose answer got lost knows it's its own.
  mark       TEXT NOT NULL,
  data       TEXT NOT NULL,
  sources    TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

-- Files brought into the editor that aren't songs in the library. A project's copy uses the same ones.
CREATE TABLE project_files (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id    TEXT NOT NULL,
  r2_key       TEXT NOT NULL,
  r2_upload_id TEXT,
  size_bytes   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, source_id)
);
