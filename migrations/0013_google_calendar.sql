-- Google Calendar, read and written through Google's Calendar MCP server.
-- One account. The grant is encrypted with GRANT_KEYS, like the other sources.
CREATE TABLE calendar_account (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  state TEXT NOT NULL DEFAULT 'disconnected' CHECK (state IN ('disconnected', 'connected', 'expired')),
  ciphertext TEXT,
  nonce TEXT,
  key_version INTEGER,
  expires_at INTEGER,
  -- One sign-in at a time, single use.
  pending_hash TEXT,
  pending_owner_hash TEXT,
  pending_ciphertext TEXT,
  pending_nonce TEXT,
  pending_key_version INTEGER,
  pending_expires_at INTEGER,
  -- The sign-in Google is answering right now. Connect and Disconnect clear it, so an older answer cannot be stored.
  completing_hash TEXT,
  -- [{ id, name, shown, syncedAt }]
  calendars TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(calendars)),
  calendars_at INTEGER NOT NULL DEFAULT 0,
  task_calendar_id TEXT,
  last_success_at INTEGER,
  error_code TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  -- Goes up when a choice changes. A running pass keeps its lease, but may no longer store what it read.
  epoch INTEGER NOT NULL DEFAULT 1,
  -- Written into every event Qamra creates. A link to a task alone never makes an event Qamra's.
  event_tag TEXT NOT NULL
);
INSERT INTO calendar_account (id, event_tag) VALUES (1, lower(hex(randomblob(8))));

CREATE TABLE calendar_events (
  calendar_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  title TEXT,
  all_day INTEGER NOT NULL CHECK (all_day IN (0, 1)),
  starts_at INTEGER,
  ends_at INTEGER,
  -- Days in the planning zone. last_date is included.
  first_date TEXT NOT NULL,
  last_date TEXT NOT NULL,
  url TEXT,
  task_id TEXT,
  PRIMARY KEY (calendar_id, event_id)
);
CREATE INDEX calendar_events_last_date ON calendar_events (last_date);

-- No foreign key to tasks: a task that is gone must still take its event with it.
CREATE TABLE calendar_task_links (
  task_id TEXT PRIMARY KEY NOT NULL,
  calendar_id TEXT NOT NULL,
  -- NULL while the event is being created. A crash in between is repaired from the sync ID in the event.
  event_id TEXT,
  event_date TEXT NOT NULL,
  event_title TEXT NOT NULL,
  -- 1 after the owner deleted the event in Google. It comes back only when the task gets another day.
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
  updated_at INTEGER NOT NULL
);
