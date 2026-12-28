-- Web Push subscriptions, deduplication state, and quiet hours preferences.
ALTER TABLE settings ADD COLUMN quiet_hours_start INTEGER;
ALTER TABLE settings ADD COLUMN quiet_hours_end INTEGER;

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_sent_at INTEGER,
  last_error TEXT
);

CREATE TABLE push_dispatches (
  item_id TEXT PRIMARY KEY NOT NULL,
  fingerprint TEXT NOT NULL,
  notified_at INTEGER NOT NULL
);
