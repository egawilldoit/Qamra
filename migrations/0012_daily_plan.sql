ALTER TABLE tasks ADD COLUMN someday INTEGER NOT NULL DEFAULT 0 CHECK(someday IN (0,1));
ALTER TABLE tasks ADD COLUMN evening INTEGER NOT NULL DEFAULT 0 CHECK(evening IN (0,1));
ALTER TABLE tasks ADD COLUMN today_pick_date TEXT;
ALTER TABLE tasks ADD COLUMN today_pick_rank INTEGER CHECK(today_pick_rank IS NULL OR today_pick_rank BETWEEN 1 AND 5);
CREATE INDEX tasks_pick_date ON tasks(today_pick_date,today_pick_rank);
CREATE INDEX tasks_start_date ON tasks(start_date);
CREATE TABLE day_plans (
  local_date TEXT PRIMARY KEY NOT NULL,
  planned_at INTEGER,
  shutdown_at INTEGER,
  note TEXT,
  picks_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(picks_json)),
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE task_plan_operations (
  operation_id TEXT PRIMARY KEY NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
