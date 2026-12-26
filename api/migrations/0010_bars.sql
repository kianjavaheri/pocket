-- Bars and sections of a version, as JSON (BarInfo in shared/types.ts): from the WAV, or set by hand.
-- NULL until a client has read the file.
ALTER TABLE track_versions ADD COLUMN bars TEXT;
