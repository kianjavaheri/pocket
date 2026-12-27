-- General notes keep the text and the bullet points apart: `notes` is the text, `notes_bullets` the
-- points. NULL = from before that; the notes then belong to whichever style the song was set to
-- (see notesOfRow in lib/library.ts), so nothing has to be rewritten here.
ALTER TABLE tracks ADD COLUMN notes_bullets TEXT;
