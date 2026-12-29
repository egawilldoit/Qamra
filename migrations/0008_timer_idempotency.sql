-- Phase 2: native timer idempotency and optimistic concurrency on task_sessions.
-- Never edit 0006 or 0007 (already applied in production).
ALTER TABLE task_sessions ADD COLUMN idempotency_key TEXT;
ALTER TABLE task_sessions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX task_sessions_idempotency
  ON task_sessions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
