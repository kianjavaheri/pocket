-- Emailed codes for setting a new password. Only an HMAC of the code is kept. Rows stay a day after
-- they're used, because they're also what limits how many emails one address can be sent.
CREATE TABLE password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER
);
CREATE INDEX idx_password_resets_user ON password_resets(user_id, created_at);
