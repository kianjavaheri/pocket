-- What's special about a version (JSON array, like ["vocals"]), so that it doesn't have to be in its name. Null: nothing.
ALTER TABLE track_versions ADD COLUMN flares TEXT;
