-- Automatic status goes by a song's length too (autoStatus in shared/types.ts): long songs with one version were all
-- called an idea. Once for the songs there are; ones with a status picked by hand stay as they are.
UPDATE tracks SET status = (
  SELECT CASE MAX(
    CASE WHEN COALESCE(c.duration_ms, 0) < 75000 THEN 0 WHEN c.duration_ms < 105000 THEN 1 ELSE 2 END,
    (SELECT CASE WHEN COUNT(*) >= 4 THEN 2 WHEN COUNT(*) >= 2 THEN 1 ELSE 0 END FROM track_versions v WHERE v.track_id = tracks.id AND v.status = 'ready')
  ) WHEN 2 THEN 'refining' WHEN 1 THEN 'wip' ELSE 'idea' END
  FROM track_versions c WHERE c.id = tracks.current_version_id
)
WHERE status_auto = 1 AND current_version_id IN (SELECT id FROM track_versions);

-- A note belongs to one version now. The ones that don't say which go to the song's current one, so they don't move along
-- with every new version. (Not those of a deleted version: they go back to it when it's restored.)
UPDATE notes SET version_id = (SELECT current_version_id FROM tracks WHERE tracks.id = notes.track_id)
WHERE version_id IS NULL
  AND id NOT IN (SELECT j.value FROM trash, json_each(trash.data, '$.noteIds') j WHERE trash.kind = 'version');
