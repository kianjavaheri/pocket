-- How a computer's export folders are laid out, to look through on the phone. Only names, and only of songs that are in Pocket.
CREATE TABLE folder_maps (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL,
  device_name TEXT NOT NULL,
  data        TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, device_id)
);
