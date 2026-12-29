-- The version of the song a stem's file was made for, when that's been said. Null: Pocket goes by the file's name and by
-- when it was made (shared/stemVersions.ts). An id that isn't there any more counts as null.
ALTER TABLE track_versions ADD COLUMN made_for TEXT;
