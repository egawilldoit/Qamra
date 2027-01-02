-- The private calendar link. No row means the link is off.
CREATE TABLE calendar_feed (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  -- Requests are checked against the hash only.
  token_hash TEXT NOT NULL,
  -- The token itself, encrypted with GRANT_KEYS, so Settings can show the link again.
  ciphertext TEXT NOT NULL,
  nonce TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
