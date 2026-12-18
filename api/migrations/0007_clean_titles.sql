-- Strip version/render trailers from auto-named tracks ("julien_5" -> "julien") on next load.
UPDATE users SET regrouped_at = NULL;
