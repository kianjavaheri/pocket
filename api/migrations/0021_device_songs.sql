-- Songs that are only on one device can be in collections too. The audio never comes here: this is just
-- enough to say what they are and where, for the other devices.
CREATE TABLE device_songs (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id          TEXT NOT NULL,
  title       TEXT NOT NULL,
  artist      TEXT,
  duration_ms INTEGER,
  device_id   TEXT NOT NULL,
  device_name TEXT NOT NULL,
  -- In Recently deleted on its device: out of sight, but its places are kept.
  hidden      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);

-- `position` counts together with the one in pack_tracks.
CREATE TABLE pack_device_songs (
  pack_id  TEXT NOT NULL REFERENCES packs(id) ON DELETE CASCADE,
  song_id  TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (pack_id, song_id)
);
CREATE INDEX pack_device_songs_song ON pack_device_songs(song_id);
