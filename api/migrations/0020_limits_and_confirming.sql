-- Counting tries (signing in, signing up, codes), so passwords can't be guessed one after the other.
CREATE TABLE attempts (
  key   TEXT PRIMARY KEY,
  n     INTEGER NOT NULL,
  until INTEGER NOT NULL
);
CREATE INDEX attempts_until ON attempts(until);

-- When the owner showed the address is theirs: with a code, or by signing in with Apple.
ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
UPDATE users SET email_verified_at = created_at WHERE apple_sub IS NOT NULL;

-- Bytes. NULL: the normal limit (lib/limits.ts). -1: none, like every account from before there were limits.
ALTER TABLE users ADD COLUMN storage_limit INTEGER;
UPDATE users SET storage_limit = -1;

-- The same kind of code confirms an address.
ALTER TABLE password_resets ADD COLUMN kind TEXT NOT NULL DEFAULT 'reset';
