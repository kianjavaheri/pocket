-- Changing your name now changes it on the songs you produced (api/src/lib/producers.ts). This does it for
-- names changed before that: songs that still say what the account was called when it was made, which is the
-- first part of its email address.
UPDATE tracks SET producer = trim(replace(', ' || producer || ',', ', ' || who.old || ',', ', ' || who.name || ','), ', ')
FROM (
  SELECT id, substr(email, 1, instr(email, '@') - 1) AS old, trim(replace(display_name, ',', ' ')) AS name
  FROM users WHERE instr(email, '@') > 1
) AS who
WHERE tracks.user_id = who.id AND who.name <> '' AND who.name <> who.old
  AND instr(', ' || producer || ',', ', ' || who.old || ',') > 0
  -- Already says the new name too: that would list it twice.
  AND instr(', ' || producer || ',', ', ' || who.name || ',') = 0;
