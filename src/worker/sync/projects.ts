import type { IdentityObservation } from '../../domain/types'
import { sha256 } from '../crypto'

type StoredLink = { project_id: string | null; explicit: number; revision: number }

/** 'EGA House' and 'ega-house' are the same project. */
export const normalizeName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * Gives every source project a Qamra project of the same name. A link the owner
 * has changed has a higher revision and is left alone, also when it is empty.
 */
export async function autoLinkStatements(
  db: D1Database,
  connectionId: string,
  identities: readonly IdentityObservation[],
  stored: (identity: IdentityObservation) => StoredLink | undefined,
): Promise<D1PreparedStatement[]> {
  const open = identities.filter((identity) => {
    if (identity.type !== 'ega_project' && identity.type !== 't3_project') return false
    const link = stored(identity)
    return !link || (link.project_id === null && link.explicit === 0 && link.revision === 1)
  })
  if (open.length === 0) return []
  const { results } = await db.prepare('SELECT id, name FROM projects').all<{ id: string; name: string }>()
  const byName = new Map(results.map((row) => [normalizeName(row.name) || row.name.trim(), row.id]))
  const created: { id: string; name: string }[] = []
  const linked: { type: string; nativeId: string; projectId: string }[] = []
  for (const { type, nativeId, label } of open) {
    // A project for the home folder can be called '~', which has no letters to compare.
    const key = normalizeName(label) || label.trim()
    if (!key) continue
    let projectId = byName.get(key)
    if (!projectId) {
      // The ID follows from the name, so two sources that sync at once agree on it.
      projectId = `p_${(await sha256(`project|${key}`)).slice(0, 22)}`
      byName.set(key, projectId)
      created.push({ id: projectId, name: label.trim().slice(0, 80) })
    }
    linked.push({ type, nativeId, projectId })
  }
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO projects (id, name, sort_order)
         SELECT json_extract(value, '$.id'), json_extract(value, '$.name'),
           (SELECT COALESCE(MAX(sort_order), 0) FROM projects) + key + 1 FROM json_each(?1)`,
      )
      .bind(JSON.stringify(created)),
    db
      .prepare(
        `UPDATE project_links SET project_id = (
           SELECT json_extract(value, '$.projectId') FROM json_each(?2)
           WHERE json_extract(value, '$.type') = identity_type AND json_extract(value, '$.nativeId') = native_id)
         WHERE connection_id = ?1 AND project_id IS NULL AND explicit = 0 AND revision = 1
           AND identity_type || ':' || native_id IN (
             SELECT json_extract(value, '$.type') || ':' || json_extract(value, '$.nativeId') FROM json_each(?2))`,
      )
      .bind(connectionId, JSON.stringify(linked)),
    remapItems(db, connectionId),
    // History recorded before the project existed. A project it already has stays.
    ...['outcomes', 'events'].map((table) =>
      db
        .prepare(
          `UPDATE ${table} SET project_id = (SELECT i.project_id FROM items i WHERE i.id = ${table}.item_id)
           WHERE connection_id = ?1 AND project_id IS NULL
             AND EXISTS (SELECT 1 FROM items i WHERE i.id = ${table}.item_id AND i.project_id IS NOT NULL)`,
        )
        .bind(connectionId),
    ),
  ]
}

/** Re-resolves current rows. History keeps the project it was recorded under. */
export const remapItems = (db: D1Database, connectionId: string) => {
  const link = (type: string, key: string) =>
    `(SELECT l.project_id FROM project_links l WHERE l.connection_id = items.connection_id
       AND l.identity_type = ${type} AND l.native_id = ${key})`
  const container = "CASE items.kind WHEN 'task' THEN 'ega_project' WHEN 'thread' THEN 't3_project' ELSE 'hermes_bot' END"
  const jobKey = "CASE items.kind WHEN 'job' THEN items.native_key WHEN 'incident' THEN items.parent_key END"
  const itemKey = "items.kind || ':' || items.native_key"
  const resolved = `CASE WHEN EXISTS (SELECT 1 FROM project_links o WHERE o.connection_id = items.connection_id
        AND o.identity_type = 'item' AND o.native_id = ${itemKey} AND (o.explicit = 1 OR o.project_id IS NOT NULL))
      THEN ${link("'item'", itemKey)}
      ELSE COALESCE(${link("'hermes_job'", jobKey)}, ${link(container, 'items.container_key')}) END`
  return db
    .prepare(
      `UPDATE items SET project_id = ${resolved} WHERE connection_id = ?1 AND project_id IS NOT (${resolved})`,
    )
    .bind(connectionId)
}
