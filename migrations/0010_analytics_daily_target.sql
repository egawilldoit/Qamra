-- Analytics: an optional daily work target, in minutes, set from the Analytics page.
-- NULL means no target is set. Never edit earlier migrations.
ALTER TABLE settings ADD COLUMN daily_target_minutes INTEGER
  CHECK (daily_target_minutes IS NULL OR (daily_target_minutes BETWEEN 1 AND 1440));
