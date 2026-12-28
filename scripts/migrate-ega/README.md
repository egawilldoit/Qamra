# EGA House → Qamra match-file migration

Moves EGA House areas, projects, tasks, subtasks, dependencies, work blocks, timer
sessions and all Money history from Supabase into Qamra's permanent D1 tables
(migration `0006_native_projects_tasks_money.sql`). Nothing here writes to Supabase.

The flow is one versioned match file:

```
Supabase ──export-supabase.mjs──▶ ega-export.json ──convert-to-d1.mjs──▶ import.sql + checksums.json
                                                                          │
                                              wrangler d1 execute ◀───────┘
                                                                          │
                                                              verify-d1.mjs (exit 1 on any mismatch)
```

Requires Node 22.19+ and the `psql` client for the export. No npm dependencies.

## 0. Full archive (keep this forever)

```sh
pg_dump "$DATABASE_URL" --format=custom --no-owner --file="ega-house-archive-$(date +%F).dump"
```

Goals, notes, reviews, attachments and everything else stay in this archive.

## 1. Apply the D1 schema

```sh
npx wrangler d1 migrations apply qamra --local  --config wrangler.local.jsonc
npx wrangler d1 migrations apply qamra --remote --config wrangler.local.jsonc
```

## 2. Export the match file (read-only)

```sh
export DATABASE_URL='postgres://…'   # Supabase connection string; never commit it
node scripts/migrate-ega/export-supabase.mjs --out ega-export.json --zone Africa/Casablanca
```

The export runs in one `REPEATABLE READ READ ONLY` transaction. The file holds every
chosen table plus checksums: row counts, total tracked seconds, and per-period cash
(opening + in − out, soft-deleted movements excluded). `--zone` sets the time zone
used to put each timer session on a local day.

## 3. Convert and validate offline

```sh
node scripts/migrate-ega/convert-to-d1.mjs ega-export.json --out import.sql --checksums checksums.json
```

The converter refuses the file when a foreign key is broken, a status is unknown,
money is not whole centimes, more than one timer is running, or the file's own
checksums disagree with its rows. Output is deterministic.

Type mapping: UUID → TEXT, timestamptz → epoch ms, boolean → 0/1, jsonb and arrays →
JSON TEXT, date → `YYYY-MM-DD`. `task_recurrences` is folded into `tasks.recurrence`.
EGA `focus_rank` becomes `tasks.focus_pin = 1` (the rank is kept in `focus_rank`).

Projects: an EGA project already linked to a Qamra project (through `project_links`,
connection `ega`, identity `ega_project`) is merged into that Qamra project, whose ID
stays the same, so its links to T3 threads and Hermes bots keep working. The EGA UUID
is stored in `projects.ega_project_id`. Any other EGA project becomes a new Qamra
project that keeps its EGA UUID as its ID.

## 4. Dry-run locally

```sh
npx wrangler d1 execute qamra --local --config wrangler.local.jsonc --file import.sql
node scripts/migrate-ega/verify-d1.mjs checksums.json --local --config wrangler.local.jsonc
```

## 5. Load and verify production

```sh
npx wrangler d1 export qamra --remote --config wrangler.local.jsonc --output "qamra-before-import-$(date +%F).sql"
npx wrangler d1 execute qamra --remote --config wrangler.local.jsonc --file import.sql
node scripts/migrate-ega/verify-d1.mjs checksums.json --remote --config wrangler.local.jsonc
```

Loading runs outside the Worker, so the 10 ms CPU limit does not apply. Every insert
is `INSERT OR IGNORE`, so running the file again changes nothing. The one exception is
`time_daily`, which is rebuilt from the sessions in D1 on every load; do not reload
the file after the native timer (Phase 2) starts writing sessions.

## 6. Turn off the EGA House sync

When verification passes, turn off **EGA House sync** in Settings (or
`PUT /api/native/sync` with `{ "egaSyncEnabled": false }`). The cron then skips every
EGA House scope.

## Tests

```sh
node --import ./test/resolve.mjs --test test/migrate-ega.test.ts test/native-api.test.ts
```

Keep `ega-export.json`, `import.sql` and `checksums.json` out of git: they contain
your data.
