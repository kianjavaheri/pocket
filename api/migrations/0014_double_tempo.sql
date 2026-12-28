-- Measured as 200 BPM or more: that's twice the real tempo (see measuredBpm in shared/bars.ts).
-- Not the ones someone typed in, or that the file itself says.
UPDATE track_versions SET bpm = bpm / 2
WHERE bpm >= 200 AND bpm = CAST(bpm AS INTEGER) AND CAST(bpm AS INTEGER) % 2 = 0
  AND bpm_manual = 0 AND (bars IS NULL OR json_extract(bars, '$.bpm') IS NULL);
