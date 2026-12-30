# EGA House → Qamra match-file migration

Moves EGA House areas, projects, tasks, subtasks, dependencies, work blocks, timer
sessions and all Money history from Supabase into Qamra's permanent D1 tables
(migrations `0006_native_projects_tasks_money.sql` and `0007_ega_project_map_session_days.sql`).
Nothing here writes to Supabase.

The flow is one versioned match file:

```
Supabase ──export-supabase.mjs──▶ ega-export.json ──convert-to-d1.mjs──▶ import.sql + checksums.json
                                                                          │
                                              wrangler d1 execute ◀───────┘
                                                                          │
                                                              verify-d1.mjs (exit 1 on any mismatch)
```

Requires Node 22.19+ and the `psql` client for the export. No npm dependencies.

## Before you start: set the connection string

```sh
export DATABASE_URL='postgres://…'   # Supabase connection string; never commit it
```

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
stays the same, so its links to T3 threads and Hermes bots keep working. Any other EGA
project becomes a new Qamra project that keeps its EGA UUID as its ID.

Every mapping is recorded in `ega_project_map` (one row per EGA project). If several
EGA projects are linked to the same Qamra project, they all map to it: no extra empty
project is created, and their tasks and tracked time land in that one project. Only
the lowest EGA id writes its snapshot status, area and description to the shared
project, and `projects.ega_project_id` keeps that id.

Replay: the snapshot metadata of a Qamra project is written only the first time an
EGA project is imported into it. Running `import.sql` again does not overwrite a
status, archive state, area or description changed in Qamra since then. The first
write bumps the project `revision`.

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
is `INSERT OR IGNORE`, and project metadata is written only once, so running the file
again does not undo edits made in Qamra. `time_daily` is rebuilt from the sessions in
D1 on every load; do not reload the file after the native timer (Phase 2) starts
writing sessions.

## Cutover: freeze EGA House writes first

The export is a point-in-time snapshot. Anything written in EGA House after the
export is not in D1, even when verification passes.

1. Before the final export, stop every EGA House writer: stop using the EGA House web
   and Android apps, pause agents or MCP clients that write to EGA House, and stop any
   running EGA timer.
2. Take the final export (step 2), convert it (step 3), and load it into production
   (step 5).
3. Verify (step 5). Then export EGA House again to a second file and compare its
   checksums with the first:

   ```sh
   node scripts/migrate-ega/export-supabase.mjs --out ega-export-check.json --zone Africa/Casablanca
   node scripts/migrate-ega/convert-to-d1.mjs ega-export-check.json --out import-check.sql --checksums checksums-check.json
   diff checksums.json checksums-check.json && echo "No changes in EGA House since the export"
   ```

4. If the checksums differ, EGA House changed after the export. Rows that were not
   imported yet are added by loading `import-check.sql`, but rows that already exist
   are skipped (`INSERT OR IGNORE`), so edits to existing rows are not copied. Compare
   the changed rows by hand, or restore the pre-import D1 backup
   (`qamra-before-import-….sql`), and repeat from step 1 with writers stopped.
5. Keep EGA House frozen (read-only) until Qamra is the only place you write.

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

## Pre-import project & safety report

Before converting or loading the final import, run the pre-import report against your
target D1 database to inspect which EGA projects will merge via `project_links`, which
will be created new (by status), and any possible name duplicates of existing Qamra projects:

```sh
node scripts/migrate-ega/pre-import-report.mjs ega-export.json --remote --config wrangler.local.jsonc
```

## Open-timer and post-cutover guards

- **Open timer:** `convert-to-d1.mjs` refuses by default when `task_sessions` contains a
  running timer (`ended_at IS NULL`). Stop any active timer in EGA House before the final
  export. For a non-final dry run while EGA House is still in use, pass `--allow-open-timer`.
- **Post-native-write guard:** `import.sql` checks at startup that D1 does not already hold
  native-created `task_sessions` or `personal_expenses` rows outside the match file. If you
  have already started using Qamra's native timer or Money, `import.sql` aborts immediately
  so it cannot corrupt live data.

## Restoring a `wrangler d1 export` backup

`wrangler d1 export` emits `CREATE TABLE` statements alphabetically with `INSERT`s interleaved,
which fails with `no such table` when loaded directly into an empty SQLite or local D1 database.
Use the restore helper to reorder tables before inserts:

```sh
node scripts/migrate-ega/restore-d1-backup.mjs qamra-before-import.sql --out qamra-restorable.sql
npx wrangler d1 execute qamra --local --config wrangler.local.jsonc --file qamra-restorable.sql
```


The helper writes `PRAGMA defer_foreign_keys = TRUE` (local D1 rejects `PRAGMA foreign_keys = OFF/ON`)
and places `DELETE FROM sqlite_sequence` before the inserts. It repeats that delete after the inserts,
before the dump's own `sqlite_sequence` rows, because inserting explicit ids into AUTOINCREMENT tables
adds sequence rows of its own. If the backup is gzipped, decompress it first (`gunzip -k file.sql.gz`).

## Nightly backup on the Ubuntu server

`scripts/backup-d1.sh` runs `wrangler d1 export qamra --remote --config wrangler.local.jsonc` from
`/home/ubuntu/Qamra` and writes `/home/ubuntu/qamra-backups/qamra-YYYYMMDD-HHMMSS.sql.gz`
(timestamp in Africa/Casablanca). Files and the log are mode 600, the directory is 700, and the
newest 30 backups are kept. A failure exits non-zero and appends an error to
`/home/ubuntu/qamra-backups/backup.log`, with token-like values redacted. Wrangler must already be
logged in for the `ubuntu` user, and `wrangler.local.jsonc` must exist in the repo directory.

Install the cron job as `ubuntu`:

```sh
chmod +x /home/ubuntu/Qamra/scripts/backup-d1.sh
crontab -e
```

Add:

```cron
CRON_TZ=Africa/Casablanca
0 3 * * * /home/ubuntu/Qamra/scripts/backup-d1.sh
```

`CRON_TZ` makes 03:00 follow Africa/Casablanca even if the server clock is UTC. Run it once by hand
and check the result:

```sh
/home/ubuntu/Qamra/scripts/backup-d1.sh; echo "exit=$?"
ls -l /home/ubuntu/qamra-backups
tail -n 5 /home/ubuntu/qamra-backups/backup.log
```

### Test a restore locally

Do this on a development machine, never against the remote database. Copy a backup down, then load it
into a separate local D1 directory so the normal local database is untouched:

```sh
mkdir -p /tmp/qamra-restore-test && cd /tmp/qamra-restore-test
gunzip -k /path/to/qamra-YYYYMMDD-HHMMSS.sql.gz
node /path/to/Qamra/scripts/migrate-ega/restore-d1-backup.mjs qamra-YYYYMMDD-HHMMSS.sql --out restored.sql
npx wrangler d1 execute qamra --local --config /path/to/Qamra/wrangler.local.jsonc --file restored.sql -y
npx wrangler d1 execute qamra --local --config /path/to/Qamra/wrangler.local.jsonc \
  --command "SELECT COUNT(*) AS tasks FROM tasks; SELECT COUNT(*) AS expenses FROM personal_expenses;"
```

Run these commands from `/tmp/qamra-restore-test`, because local D1 state is stored under the current
directory's `.wrangler/state`. Compare the counts with what you expect from the backup.
