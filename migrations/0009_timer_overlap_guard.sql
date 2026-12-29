-- CodeRabbit PR #3: enforce timer session overlap rejection inside the write
-- transaction. Never edit 0006, 0007 or 0008 (already applied in production).
--
-- A session covers [started_at, ended_at); a running session (ended_at NULL) is
-- treated as covering everything from its start onward.
--
-- Only sessions created in Qamra are checked on insert: their ids start with
-- 'ts_'. Imported EGA House sessions keep their Postgres UUID ids, and the real
-- history can contain overlapping sessions, so import.sql must still load them.
-- Existing rows are never rewritten by this migration.
CREATE TRIGGER task_sessions_no_overlap_insert
BEFORE INSERT ON task_sessions
WHEN NEW.id LIKE 'ts\_%' ESCAPE '\'
BEGIN
  SELECT RAISE(ABORT, 'timer_overlap')
  WHERE EXISTS (
    SELECT 1 FROM task_sessions s
    WHERE s.id <> NEW.id
      AND s.started_at < COALESCE(NEW.ended_at, 9223372036854775807)
      AND COALESCE(s.ended_at, 9223372036854775807) > NEW.started_at
  );
END;

-- Moving a session in time is a native write, so it is checked for every session,
-- imported ones included. Imported overlaps stay as they are until someone edits
-- their times.
CREATE TRIGGER task_sessions_no_overlap_update
BEFORE UPDATE OF started_at, ended_at ON task_sessions
WHEN NEW.started_at IS NOT OLD.started_at OR NEW.ended_at IS NOT OLD.ended_at
BEGIN
  SELECT RAISE(ABORT, 'timer_overlap')
  WHERE EXISTS (
    SELECT 1 FROM task_sessions s
    WHERE s.id <> NEW.id
      AND s.started_at < COALESCE(NEW.ended_at, 9223372036854775807)
      AND COALESCE(s.ended_at, 9223372036854775807) > NEW.started_at
  );
END;
