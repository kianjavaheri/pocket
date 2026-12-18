-- Names now ignore tempo/key tags ("flies 156BPM C#m" = "flies") and versions take BPM/key from
-- their file names. Run the one-time library tidy again so existing tracks pick that up.
UPDATE users SET regrouped_at = NULL;
