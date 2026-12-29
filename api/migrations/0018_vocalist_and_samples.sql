-- Who sings or raps on a song (several people are separated by commas), and what's known about the samples in it.
ALTER TABLE tracks ADD COLUMN vocalist TEXT;
ALTER TABLE tracks ADD COLUMN samples TEXT;
