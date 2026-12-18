-- General notes can be free text or a bullet list; remember which one the owner picked.
ALTER TABLE tracks ADD COLUMN notes_style TEXT NOT NULL DEFAULT 'text';
