#!/usr/bin/env node
// Pre-import report: shows which EGA projects will merge via project_links,
// which will be created new (grouped by status), possible name duplicates of
// existing Qamra projects, and safety warnings (open timers or existing native data).
//
//   node scripts/migrate-ega/pre-import-report.mjs ega-export.json --local [--config wrangler.local.jsonc]
//   node scripts/migrate-ega/pre-import-report.mjs ega-export.json --remote [--config wrangler.local.jsonc]
//   node scripts/migrate-ega/pre-import-report.mjs ega-export.json --sqlite path/to.db

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const normalizeName = (name) =>
  String(name ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

export function buildPreImportReport(exportFile, d1State) {
  const egaProjects = exportFile.tables?.projects ?? []
  const egaTasks = exportFile.tables?.tasks ?? []
  const egaSessions = exportFile.tables?.task_sessions ?? []

  const taskCountByEga = new Map()
  for (const t of egaTasks) {
    taskCountByEga.set(t.project_id, (taskCountByEga.get(t.project_id) ?? 0) + 1)
  }

  const qamraById = new Map(d1State.projects.map((p) => [p.id, p]))
  const linkByEga = new Map()
  for (const l of d1State.links) {
    if (l.connection_id === 'ega' && l.identity_type === 'ega_project' && l.project_id) {
      linkByEga.set(l.native_id, l.project_id)
    }
  }
  const mapByEga = new Map((d1State.projectMap ?? []).map((m) => [m.ega_project_id, m.project_id]))

  const merged = []
  const created = []
  const duplicates = []
  const byStatus = {}

  const existingNorms = d1State.projects
    .filter((p) => p.is_inbox !== 1)
    .map((p) => ({ id: p.id, name: p.name, norm: normalizeName(p.name) }))
    .filter((p) => p.norm.length > 0)

  for (const p of egaProjects) {
    // Same precedence as convert-to-d1.mjs: earlier map, project link, projects.ega_project_id, projects.id.
    const byEgaColumn = d1State.projects.find((q) => q.ega_project_id === p.id)?.id ?? null
    const byOwnId = qamraById.has(p.id) ? p.id : null
    const linkedId = mapByEga.get(p.id) ?? linkByEga.get(p.id) ?? byEgaColumn ?? byOwnId
    const tasks = taskCountByEga.get(p.id) ?? 0
    if (linkedId && qamraById.has(linkedId)) {
      merged.push({
        egaId: p.id,
        egaName: p.name,
        status: p.status,
        tasks,
        qamraId: linkedId,
        qamraName: qamraById.get(linkedId).name,
      })
    } else {
      created.push({ egaId: p.id, egaName: p.name, status: p.status, tasks })
      byStatus[p.status] = (byStatus[p.status] ?? 0) + 1
      const norm = normalizeName(p.name)
      if (norm.length >= 2) {
        const matches = existingNorms.filter(
          (q) => q.norm === norm || (norm.length >= 4 && q.norm.length >= 4 && (q.norm.includes(norm) || norm.includes(q.norm))),
        )
        if (matches.length > 0) {
          duplicates.push({
            egaId: p.id,
            egaName: p.name,
            status: p.status,
            tasks,
            candidates: matches.map((m) => ({ id: m.id, name: m.name })),
          })
        }
      }
    }
  }

  const openTimers = egaSessions.filter((s) => s.ended_at === null || s.ended_at === undefined)
  const warnings = []
  if (openTimers.length > 0) {
    warnings.push(
      openTimers.length +
        ' open timer(s) in ega-export.json. Stop the timer in EGA House before the final export.',
    )
  }
  if (d1State.nativeSessionCount > 0 || d1State.nativeExpenseCount > 0) {
    warnings.push(
      'D1 already contains ' +
        d1State.nativeSessionCount +
        ' task_sessions and ' +
        d1State.nativeExpenseCount +
        ' personal_expenses. Do not run import.sql if native Qamra writes have started.',
    )
  }

  return {
    totalEgaProjects: egaProjects.length,
    merged,
    created,
    byStatus,
    duplicates,
    openTimerCount: openTimers.length,
    warnings,
  }
}

function queryD1(args, sqlStatements) {
  const option = (name, fallback) => {
    const i = args.indexOf(name)
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback
  }
  const sqlitePath = option('--sqlite', null)
  if (sqlitePath) {
    const db = new DatabaseSync(sqlitePath, { readOnly: true })
    const out = sqlStatements.map((sql) => db.prepare(sql).all())
    db.close()
    return out
  }
  const remote = args.includes('--remote')
  const config = option('--config', null)
  const database = option('--database', 'qamra')
  const persist = option('--persist-to', null)
  const wArgs = ['d1', 'execute', database, remote ? '--remote' : '--local', '--json', '--command', sqlStatements.join(';\n')]
  if (config) wArgs.push('--config', config)
  if (persist) wArgs.push('--persist-to', persist)
  const res = spawnSync('npx', ['wrangler', ...wArgs], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (res.status !== 0) {
    console.error('wrangler d1 execute failed:\n' + (res.stderr || res.stdout))
    process.exit(2)
  }
  const text = res.stdout.slice(res.stdout.indexOf('['))
  return JSON.parse(text).map((e) => e.results)
}

function main() {
  const args = process.argv.slice(2)
  const input = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
  if (!input || (!args.includes('--local') && !args.includes('--remote') && !args.includes('--sqlite'))) {
    console.error('Usage: node scripts/migrate-ega/pre-import-report.mjs ega-export.json (--local | --remote | --sqlite file) [--config file] [--database name] [--persist-to dir]')
    process.exit(2)
  }
  const exportFile = JSON.parse(readFileSync(input, 'utf8'))
  const [projects, links, projectMap, sessionCount, expenseCount] = queryD1(args, [
    'SELECT id, name, archived, is_inbox, ega_project_id FROM projects',
    'SELECT connection_id, identity_type, native_id, project_id FROM project_links',
    'SELECT ega_project_id, project_id FROM ega_project_map',
    'SELECT COUNT(*) AS n FROM task_sessions',
    'SELECT COUNT(*) AS n FROM personal_expenses',
  ])
  const report = buildPreImportReport(exportFile, {
    projects,
    links,
    projectMap,
    nativeSessionCount: Number(sessionCount[0]?.n ?? 0),
    nativeExpenseCount: Number(expenseCount[0]?.n ?? 0),
  })

  console.log('Pre-import report (' + report.totalEgaProjects + ' EGA projects):')
  console.log('  Will merge into existing Qamra projects: ' + report.merged.length)
  for (const m of report.merged) {
    console.log('    - EGA "' + m.egaName + '" (' + m.egaId + ') -> Qamra "' + m.qamraName + '" (' + m.qamraId + ')')
  }
  console.log('  Will be created NEW:                     ' + report.created.length)
  for (const c of report.created) {
    console.log('    - EGA "' + c.egaName + '" (' + c.egaId + ') [' + c.status + ', ' + c.tasks + ' tasks]')
  }
  for (const [status, count] of Object.entries(report.byStatus)) {
    console.log('    - ' + status + ': ' + count)
  }
  if (report.duplicates.length > 0) {
    console.log('\nPossible name duplicates of existing Qamra projects (' + report.duplicates.length + '):')
    for (const d of report.duplicates) {
      const names = d.candidates.map((c) => c.name + ' (' + c.id + ')').join(', ')
      console.log('  * EGA "' + d.egaName + '" [' + d.status + ', ' + d.tasks + ' tasks] -> maybe ' + names)
    }
  } else {
    console.log('\nNo obvious name duplicates among new projects.')
  }
  if (report.warnings.length > 0) {
    console.log('\nWARNINGS:')
    for (const w of report.warnings) console.log('  ! ' + w)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
