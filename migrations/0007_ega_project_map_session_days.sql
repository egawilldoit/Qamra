-- Phase 1 review fixes.
-- ega_project_map records which Qamra project each imported EGA House project
-- belongs to. Several EGA projects may share one Qamra project; the map keeps
-- every EGA identity, while projects.ega_project_id holds only the first one.
-- metadata_applied = 1 once the EGA snapshot fields were written to the target,
-- so re-running import.sql never overwrites edits made in Qamra afterwards.
CREATE TABLE ega_project_map (
  ega_project_id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  metadata_applied INTEGER NOT NULL DEFAULT 0 CHECK (metadata_applied IN (0, 1)),
  imported_at INTEGER NOT NULL
);
CREATE INDEX ega_project_map_project ON ega_project_map (project_id);

-- The local day (planning zone at import) each imported session belongs to, so
-- the daily rollup can be rebuilt in SQL inside the same transaction as a task move.
ALTER TABLE task_sessions ADD COLUMN local_date TEXT;
CREATE INDEX task_sessions_local_date ON task_sessions (local_date);

-- Databases that already applied 0006 before the archived-status backfill was added.
UPDATE projects SET status = 'archived' WHERE archived = 1 AND status <> 'archived';
