-- What a version is called instead of "v6" (label) and instead of its file's name (name). Null: nothing typed in.
-- `filename` stays what the file was called: new exports are matched by it.
ALTER TABLE track_versions ADD COLUMN label TEXT;
ALTER TABLE track_versions ADD COLUMN name TEXT;
