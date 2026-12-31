-- When an upload began (created_at can be the date of the render). One that never finished stops taking up room.
ALTER TABLE track_versions ADD COLUMN started_at INTEGER;
