-- Track status, to-do vs comment notes, range notes, audio analysis, richer share links.

-- Where a track is in its life. `status_auto` = 1 while Pocket manages it from activity
-- (more versions → further along); choosing a status by hand turns that off.
ALTER TABLE tracks ADD COLUMN status TEXT NOT NULL DEFAULT 'idea'
  CHECK (status IN ('idea', 'wip', 'mixing', 'refining', 'done'));
ALTER TABLE tracks ADD COLUMN status_auto INTEGER NOT NULL DEFAULT 1;

-- Notes: a to-do (something to fix) or a comment (a reaction, e.g. "love this part").
ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'todo' CHECK (kind IN ('todo', 'comment'));
-- Optional end of a range note ("0:30–0:45 too busy"); NULL for a single moment.
ALTER TABLE notes ADD COLUMN end_ms INTEGER;
-- To-dos: when it was checked off, and which version was current at the time.
ALTER TABLE notes ADD COLUMN done_at INTEGER;
ALTER TABLE notes ADD COLUMN done_version_id TEXT;
-- Comments left by someone listening through a share link (NULL = the owner wrote it).
ALTER TABLE notes ADD COLUMN author_name TEXT;
ALTER TABLE notes ADD COLUMN share_token TEXT;
CREATE INDEX notes_user_kind ON notes(user_id, kind, done_at);

-- Audio analysis, computed by whichever client can decode the file. `analyzed_at` is set even
-- when tempo/key couldn't be detected, so nobody retries forever. `bpm_manual`/`key_manual`
-- mean the owner typed the value in and analysis must not overwrite it.
ALTER TABLE track_versions ADD COLUMN bpm REAL;
ALTER TABLE track_versions ADD COLUMN musical_key TEXT;
ALTER TABLE track_versions ADD COLUMN lufs REAL;
ALTER TABLE track_versions ADD COLUMN peak_db REAL;
ALTER TABLE track_versions ADD COLUMN sample_rate INTEGER;
ALTER TABLE track_versions ADD COLUMN channels INTEGER;
ALTER TABLE track_versions ADD COLUMN analyzed_at INTEGER;
ALTER TABLE track_versions ADD COLUMN bpm_manual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE track_versions ADD COLUMN key_manual INTEGER NOT NULL DEFAULT 0;

-- Share link options.
ALTER TABLE shares ADD COLUMN expires_at INTEGER;
ALTER TABLE shares ADD COLUMN password_hash TEXT;
ALTER TABLE shares ADD COLUMN allow_download INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shares ADD COLUMN allow_comments INTEGER NOT NULL DEFAULT 1;

-- Existing tracks: start them where their version count suggests.
UPDATE tracks SET status = CASE
  WHEN (SELECT COUNT(*) FROM track_versions v WHERE v.track_id = tracks.id AND v.status = 'ready') >= 4 THEN 'refining'
  WHEN (SELECT COUNT(*) FROM track_versions v WHERE v.track_id = tracks.id AND v.status = 'ready') >= 2 THEN 'wip'
  ELSE 'idea' END;
