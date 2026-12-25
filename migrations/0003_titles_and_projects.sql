-- Titles are shown from the start. Aliases remain a choice in Settings.
UPDATE settings SET title_policy = 'titles', revision = revision + 1, projection_revision = projection_revision + 1;
--> statement-breakpoint
-- The new epoch discards a pass that started without titles, and everything is read again.
UPDATE connections SET epoch = epoch + 1;
--> statement-breakpoint
INSERT OR IGNORE INTO sync_scopes (id, connection_id, scope, target, next_attempt_at)
SELECT 'ega:backlog', 'ega', 'backlog', '', 0 FROM sync_scopes WHERE id = 'ega:tasks';
--> statement-breakpoint
UPDATE sync_scopes SET next_attempt_at = 0, lease_token = NULL, lease_expires_at = 0;
--> statement-breakpoint
-- Finished subagent runs are no longer read. They crowded out the owner's own threads.
DELETE FROM outcomes WHERE item_id IN (SELECT id FROM items WHERE connection_id = 't3'
  AND json_extract(evidence, '$.relationship') = 'subagent');
--> statement-breakpoint
DELETE FROM items WHERE connection_id = 't3' AND json_extract(evidence, '$.relationship') = 'subagent'
  AND state NOT IN ('running', 'queued', 'waiting');
--> statement-breakpoint
-- A run that Qamra first saw late is dated by its last change at the source.
UPDATE outcomes SET sort_at = MIN(sort_at, COALESCE(
  (SELECT i.source_updated_at FROM items i WHERE i.id = outcomes.item_id), sort_at))
WHERE completed_at IS NULL;
