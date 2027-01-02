-- Optional hours of a task, as typed: local HH:MM on its planned day, in the planning zone. Both or neither.
-- Every existing task keeps NULL and stays all-day. A Worker that does not know these columns is not affected.
ALTER TABLE tasks ADD COLUMN start_time TEXT CHECK (start_time IS NULL OR (start_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_time < '24:00'));
ALTER TABLE tasks ADD COLUMN end_time TEXT CHECK (
  (start_time IS NULL) = (end_time IS NULL)
  AND (end_time IS NULL OR (end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time < '24:00' AND end_time > start_time))
);
