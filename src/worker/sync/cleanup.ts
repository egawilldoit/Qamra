import { CONNECTORS } from '../../connectors'
import { bumpRevision } from '../../db/rows'

const DAY_MS = 86_400_000
const BATCH = 500

/** Bounded retention pass: 30 days of history, seven days of diagnostics. */
export async function cleanup(db: D1Database): Promise<void> {
  const now = Date.now()
  const history = now - 30 * DAY_MS
  const historyDay = new Date(history).toISOString().slice(0, 10)
  const authoritative = JSON.stringify(
    Object.values(CONNECTORS).flatMap((connector) =>
      connector.scopes
        .filter((scope) => scope.authoritative)
        .map((scope) => `${connector.provider}:${scope.name}`),
    ),
  )
  const results = await db.batch([
    // Finished work that no live list holds and no history scope has shown for 30 days.
    db
      .prepare(
        `UPDATE items SET retired_at = ?1 WHERE id IN (
           SELECT i.id FROM items i WHERE i.retired_at IS NULL AND i.observed_at < ?1
             AND i.id NOT IN (SELECT item_id FROM pins)
             AND NOT EXISTS (SELECT 1 FROM memberships m JOIN sync_scopes s ON s.id = m.scope_id
               WHERE m.item_id = i.id
                 AND s.connection_id || ':' || s.scope IN (SELECT value FROM json_each(?2)))
           LIMIT ${BATCH})`,
      )
      .bind(history, authoritative),
    db
      .prepare(
        `DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE observed_at < ?1 LIMIT ${BATCH})`,
      )
      .bind(history),
    db
      .prepare(
        `DELETE FROM outcomes WHERE id IN (SELECT id FROM outcomes WHERE sort_at < ?1 LIMIT ${BATCH})`,
      )
      .bind(history),
    db
      .prepare(
        `DELETE FROM items WHERE id IN (SELECT id FROM items WHERE retired_at < ?1 LIMIT ${BATCH})`,
      )
      .bind(history),
    db.prepare('DELETE FROM plan_entries WHERE date < ?').bind(historyDay),
    db.prepare('DELETE FROM plan_days WHERE date < ?').bind(historyDay),
    db.prepare('DELETE FROM sync_runs WHERE started_at < ?').bind(now - 7 * DAY_MS),
    db.prepare('DELETE FROM oauth_sessions WHERE expires_at < ?').bind(now),
  ])
  if (results.some((result) => result.meta.changes > 0)) await bumpRevision(db).run()
}
