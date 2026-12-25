import { bumpRevision } from '../../db/rows'

const DAY_MS = 86_400_000
const BATCH = 500

/** Bounded retention pass: 30 days of history, seven days of diagnostics. */
export async function cleanup(db: D1Database): Promise<void> {
  const now = Date.now()
  const history = now - 30 * DAY_MS
  const historyDay = new Date(history).toISOString().slice(0, 10)
  const results = await db.batch([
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
