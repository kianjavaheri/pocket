-- Free-form, non-timestamped notes per track (lyrics, mix to-dos, ideas).
ALTER TABLE tracks ADD COLUMN notes TEXT NOT NULL DEFAULT '';
