import type {
  connections,
  grants,
  items,
  oauth_sessions,
  plan_days,
  push_dispatches,
  push_subscriptions,
  project_links,
  projects,
  settings,
  sync_scopes,
} from './schema'

export type SettingsRow = typeof settings.$inferSelect
export type ConnectionRow = typeof connections.$inferSelect
export type GrantRow = typeof grants.$inferSelect
export type OauthSessionRow = typeof oauth_sessions.$inferSelect
export type ScopeRow = typeof sync_scopes.$inferSelect
export type ProjectRow = typeof projects.$inferSelect
export type ProjectLinkRow = typeof project_links.$inferSelect
export type ItemRow = typeof items.$inferSelect
export type PlanDayRow = typeof plan_days.$inferSelect
export type PushSubscriptionRow = typeof push_subscriptions.$inferSelect
export type PushDispatchRow = typeof push_dispatches.$inferSelect

export async function all<T>(statement: D1PreparedStatement): Promise<T[]> {
  return (await statement.all<T>()).results
}

export async function readSettings(db: D1Database): Promise<SettingsRow> {
  const row = await db.prepare('SELECT * FROM settings WHERE id = 1').first<SettingsRow>()
  if (!row) throw new Error('settings_missing')
  return row
}

export const bumpRevision = (db: D1Database) =>
  db.prepare('UPDATE settings SET projection_revision = projection_revision + 1 WHERE id = 1')
