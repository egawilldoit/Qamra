# Qamra handoff

Repository: `egawilldoit/Qamra`. State described: 2026-12-30.

- **main:** `7e507a3ff522097a8178d5b4619e9ac96211b9d3` (PR #5), deployed.
- **PR #6 is merged:** main is `ba9e2729757401c9ce347591d4f8427bb9419961` (head was `3d3bbb5`). Whether it has been deployed is not confirmed here. Everything marked **[PR #6]** below is now on main.
- This document follows the PR #6 code. Features marked **[PR #6]** have since merged into main. Production figures come from the cutover and deploy records, not from the repository.
- The UX redesign plan to implement next is `docs/REDESIGN-PLAN.md`.

## Contents

1. What Qamra is
2. Stack and architecture
3. Product
4. History
5. EGA House migration
6. Database migrations
7. Workflow and deploy
8. Rules and conventions
9. Known gaps and ideas

## 1. What Qamra is

- Qamra (قمرة) is a **personal app** for one owner, Abdelilah Mortaki. It is not shipped to other people and has no multi-user model.
- One place to see and control everything: **Work** (projects, tasks, time), **Money**, and **Agents** (Hermes bots and T3 Code threads). It lives at https://qamra.egawilldoit.online.
- Owner time zone: **Africa/Casablanca**. The owner uses Qamra mainly as an installed **PWA on Android**.
- **Free tier only ($0).** D1 Free: 5M row reads/day, 100k row writes/day, 500 MB. Workers Free: 10 ms CPU per invocation. The remaining limit in the code is 50 outbound requests per run (`src/worker/sync/run.ts`).
- README estimates: about 30k–45k D1 writes and 1.5–3M reads per day. Each timer or task write rebuilds the whole `time_daily` table, which is fine at this size but should stay in mind.

## 2. Stack and architecture

### Runtime

```
Browser / Android PWA ── Cloudflare Access ── Cloudflare Worker (Hono) ── D1 (binding DB, database qamra)
                                                  │
                           Cloudflare cron, every minute
                                                  ├── Hermes gateway (Workers VPC → loopback beside Hermes)
                                                  ├── T3 Code MCP (OAuth, HTTPS)
                                                  └── EGA House MCP (OAuth; sync turned off since cutover)
```

- TypeScript, Hono 5, zod 4, jose. React 19, TanStack React Query and React Router, Tailwind CSS 4, Radix, lucide-react. Vite 8 builds only the client into `dist/client`; Wrangler bundles the Worker from `src/worker/index.ts`. Drizzle defines the schema (`src/db/`); runtime queries are mostly raw SQL.
- Node ≥ 22.19, pnpm 11.
- **Cloudflare Access** protects https://qamra.egawilldoit.online. The Worker also verifies the signed Access JWT on **every** request, static assets included (`src/worker/access.ts`): checks issuer, audience, origin, and the single owner. If any of the required settings is missing, everyone is denied.
- **Calendar link:** `/calendar-feed/<token>.ics` (`src/worker/calendar-feed.ts`) is the only route without that check. It is handled before it and ends there. Access needs a public path override for `/calendar-feed/*`; see README, "Calendar link".
- Non-GET API requests must carry a matching `Origin` and `x-qamra-request: 1`. The client wrapper is `src/ui/lib/api.ts`.
- `workers_dev` and `preview_urls` are off so there is no alternate URL around Access.
- **Cron:** `* * * * *`. At minute 17 of each hour the Worker runs retention cleanup (`src/worker/sync/cleanup.ts`); in other minutes it runs a sync pass (`src/worker/sync/run.ts`), at most 5 leased scopes per pass, then sends push notifications.
- **Calendar cron:** `*/2 * * * *` runs one Google Calendar pass (`src/worker/calendar.ts`) in its own invocation. The text must equal `CALENDAR_CRON` in `src/worker/index.ts`. Setup and rules: README, "Google Calendar two-way sync".
- **PWA:** `public/manifest.webmanifest` (standalone), icons, and `public/sw.js`. The service worker caches only static app-shell assets and never caches `/api/*`. Client side: `src/ui/lib/pwa.ts`.
- **Web Push:** VAPID + encrypted payloads in `src/worker/push/webpush.ts` and `src/worker/push/index.ts`. New **Needs me** items trigger notifications, respecting quiet hours. Up to 12 subscriptions. Push stays off unless all three VAPID values are set. Enable it on the phone in Settings → Notifications.

### Bindings and configuration

Defined in `src/worker/env.ts` and `wrangler.example.jsonc`. Never commit actual values.

| Name | Purpose |
| --- | --- |
| `DB`, `ASSETS` | D1 and static assets |
| `HERMES_VPC` | Optional Workers VPC binding to the Hermes gateway |
| `APP_ORIGIN`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | Deployment origin and Access verification |
| `OWNER_EMAIL` | Secret: the only allowed identity |
| `EGA_MCP_URL`, `T3_MCP_URL`, `HERMES_MCP_URL` | Source endpoints |
| `GRANT_KEYS` | Secret: versioned keys encrypting stored OAuth grants (AES-256-GCM, `src/worker/crypto.ts`) |
| `HERMES_GATEWAY_TOKEN` | Secret: shared with the Hermes gateway |
| `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` | Web Push configuration |
| `VAPID_PRIVATE_KEY` | Secret: Web Push private key |
| `GOOGLE_CLIENT_ID` | Google Calendar: the owner's own OAuth client |
| `GOOGLE_CLIENT_SECRET` | Secret: of the same client. Without both, the calendar stays off |
| `DATABASE_URL` | Local only: read-only Supabase connection for `scripts/migrate-ega/export-supabase.mjs` |

### Folder map and key modules

| Path | Contents |
| --- | --- |
| `src/domain` | Shared rules: `money.ts`, `time.ts`, `analytics.ts`, status and labels |
| `src/shared/api.ts` | Shared API types |
| `src/db` | `schema.ts` (sync cache, settings), `native.ts` (permanent tables), `rows.ts` (`readSettings`, `bumpRevision`) |
| `migrations/` | D1 SQL migrations |
| `src/connectors` | Minimal MCP client, OAuth, adapters `ega`, `t3`, `hermes`; connectors allow only fixed lists of reads and actions |
| `src/worker/index.ts` | Entry point, security headers, route mounting, cron |
| `src/worker/access.ts` | Access JWT and same-origin checks |
| `src/worker/routes/` | `read.ts`, `write.ts` (synced sources), `native.ts`, `timer.ts`, `money.ts`, `analytics.ts`; `input.ts` validates requests |
| `src/worker/sync/` | Background read-only sync and retention |
| `src/worker/recurrence.ts` | **[PR #6]** Recurring-task calculation and SQL statements |
| `src/worker/` other | `actions.ts`, `chat.ts`, `connections.ts`, `grants.ts`, `queries.ts`, `push/` |
| `src/ui` | `main.tsx`, `router.tsx`, `shell.tsx` (navigation, shortcuts), `styles.css`, `views/`, `components/`, `lib/` |
| `src/ui/components` key files | `work-tasks.tsx` (task rows, inline add, task drawer), `timer.tsx`, `quick-create.tsx`, `palette.tsx`, `sidebar.tsx`, `bot-chat.tsx` |
| `gateway/` | Python Hermes gateway, loopback only, plus policy example and systemd unit |
| `scripts/migrate-ega/` | EGA import and restore tools; see its `README.md` |
| `scripts/backup-d1.sh` | **[PR #6]** Nightly backup |
| `test/` | `node:test` tests; worker tests run against `node:sqlite` with all migrations applied |

### API routes

All are under `/api`.

- **Synced data (read):** `GET /revision`, `/overview`, `/items`, `/items/:id`, `/items/:id/content`, `/chats` and `/items/:id/chat…`, `/items/:id/question`, `/today`, `/projects`, `/projects/:id`, `/project-links`, `/outcomes`, `/activity`, `/connections`, `/settings`, `/push`.
- **Synced data (write):** pins, read positions, legacy `/projects` and project links, `POST /items/:id/actions`, `/answer`, chat actions, `POST /create`, connection connect/refresh/disconnect, `PATCH /settings`, push subscriptions and test. OAuth callback: `GET /api/oauth/:provider/callback`.
- **Native work:** `/native/areas` (list, create, patch, archive); `/native/projects` (list, get, create, patch, archive); `/native/tasks` and `/native/tasks/counts`; `POST /native/tasks`; `GET`, `PATCH`, `DELETE /native/tasks/:id` (DELETE only marks the task canceled); subtasks at `POST /native/tasks/:id/subtasks` and `PATCH`/`DELETE /native/subtasks/:id`; `GET /native/today`; `GET`/`PUT /native/sync` for the EGA sync switch.
- **Timer:** `GET /native/timer`, `GET /native/timer/summary`, `POST /native/timer/start`, `POST /native/timer/stop`, `POST /native/timer/sessions`, `PATCH`/`DELETE /native/timer/sessions/:id`.
- **Money:** `GET /native/money/summary`; `POST /native/money/periods`; movements (list, create, patch, delete); `GET /native/money/obligations`, `POST …/obligation-templates`, `POST …/obligations`, `POST …/obligations/:id/pay|waive|undo`; `PUT /native/money/budget`, `PUT /native/money/caps`; `POST /native/money/day-close`, `POST /native/money/rollover`.
- **Analytics:** `GET /native/analytics/work`, `PUT /native/analytics/target`, `GET /native/analytics/money`.

- **Google Calendar:** `GET /calendar`, `GET /calendar/events?from&to`, `POST /calendar/connect|disconnect|sync`, `PATCH /calendar`. Private link: `GET`, `POST` and `DELETE /calendar/feed`; the file itself is outside `/api`. OAuth callback: `GET /api/oauth/google/callback`.

### Data model

- Task hours (`tasks.start_time`, `end_time`) are local `HH:MM` on `planned_for_date`, both or neither. They are stored as typed and never converted. Moving the day keeps them, clearing it clears them.
- Instants are UTC epoch milliseconds; calendar dates are `YYYY-MM-DD`; money is whole MAD centimes (`*_minor`).
- Two groups: the **sync cache**, pruned after 30 days, and **permanent native tables** (from 0006), which retention never touches. Edits use `revision` or `version` for optimistic concurrency.

| Area | Tables |
| --- | --- |
| Sync cache and agents | `connections`, `grants` (encrypted), `oauth_sessions`, `sync_scopes`, `sync_runs`, `items`, `memberships`, `events`, `outcomes`, `pins`, `read_positions`, `project_links` (maps external T3/Hermes/EGA projects to Qamra projects), `lease_guard` (aborts a batch when a condition fails) |
| Google Calendar | `calendar_account` (single row: encrypted grant, calendar choices, lease), `calendar_events` (cache), `calendar_task_links` (which event belongs to which task), `calendar_feed` (the private link: hash and encrypted token, no row when off) |
| Legacy EGA plan cache | `plan_days` (includes old EGA timer state), `plan_entries` |
| Settings and push | `settings` (single row, id 1), `push_subscriptions`, `push_dispatches` |
| Projects and tasks | `areas`, `projects` (shared with the sync cache; `p_inbox` is the Inbox), `ega_project_map`, `tasks`, `task_subtasks`, `task_dependencies` |
| Work blocks | `routine_blocks`, `daily_work_blocks`, `daily_work_block_tasks` (imported; no dedicated UI route) |
| Time | `task_sessions` (at most one open session, unique index), `time_daily` (totals per local day and project) |
| Money ledger | `money_periods`, `personal_expenses` (all movement kinds, soft-deleted with `deleted_at`) |
| Money planning | `money_budget_plans`, `money_category_caps`, `money_obligation_templates`, `money_obligations`, `money_policy_versions`, `money_day_start_baselines`, `money_day_closes`, `money_period_rollovers`, `money_period_rollover_bridges`, `money_coffee_visits`, `money_coffee_visit_lines`, `money_import_adoptions` |

- Tasks: status `todo`, `in_progress`, `review`, `done`, `blocked`, `canceled`; priority `low`, `medium`, `high`, `urgent`. Project status: `planned`, `active`, `done`, `paused`, `archived`.
- Native task deletes cancel the row and keep timer history. `tasks.project_id` is `ON DELETE RESTRICT`.

### Settings (`settings` table)

| Column | Meaning |
| --- | --- |
| `owner_zone` | Display zone for synced activity and `/completed` |
| `planning_zone` | Zone for planning days, new timer sessions and rollovers; owner uses Africa/Casablanca |
| `theme` | `system`, `light`, `dark` |
| `title_policy` | `titles` or `alias` |
| `quiet_hours_start`, `quiet_hours_end` | Push quiet hours |
| `ega_sync_enabled` | 0 = skip EGA sync and hide cached EGA items; changed with `PUT /api/native/sync` |
| `daily_target_minutes` | Optional daily work target, 1–1440 |
| `revision`, `projection_revision` | Optimistic locking; the client polls `/api/revision` to see changes |

- A fresh database defaults both zones to `UTC` (`settings` DDL). The SQL default of `title_policy` is `alias`, but migration 0003 set existing data to `titles`. Some UI components fall back to Africa/Casablanca before settings load.
- UI pages: `/settings`, `/settings/connections`, `/settings/projects`.

## 3. Product

Three spaces, defined in `src/ui/lib/spaces.ts`, switched from a left icon rail on desktop.

### Work

- **`/` and `/today`:** date navigation, summary (tracked time, money left today, agents needing the owner), inline quick-add, tasks for the day. Today includes open tasks that are focus-pinned, in progress, planned for today or earlier, or due today or earlier, plus tasks done that were planned for that day.
- **`/inbox`:** open tasks in the Inbox project.
- **`/upcoming`:** open tasks planned or due after today.
- **`/anytime`:** todo, in-progress or review tasks outside the Inbox, unplanned or planned up to today.
- **`/blocked`**, **`/done`:** blocked tasks and completed native tasks.
- **`/projects`, `/projects/$id`:** areas and projects. A project has tabs **Tasks**, **Agents** (the project's agent work), and **Time**.
- **Task drawer** (`LiveTaskDetail` / `TaskDetailBody` in `src/ui/components/work-tasks.tsx`): edits title, status, priority, blocked reason, project, planned and due dates, estimate, notes, focus pin; manages the checklist; starts the timer. PR #6 adds **Repeats**.

### Timer

- `src/worker/routes/timer.ts`, `src/ui/components/timer.tsx`. One running timer at a time.
- Start on a task; start another task with `switchIfRunning` to close the running session and switch in one batch.
- Stop with an outcome (`done`, `in_progress`, `blocked`, `no_change`) and an optional handoff note (max 2000 characters).
- Manual sessions can be added, edited and deleted. Overlaps are rejected. Native session ids start with `ts_`. Start and manual creation accept idempotency keys.

### Money

- `/money` sections: Overview, Spending, Bills, Budget, Close month (`?section=`). Logic in `src/domain/money.ts` and `src/worker/routes/money.ts`. Currency MAD.
- Categories (`MONEY_CATEGORIES`, from EGA): `coffee`, `groceries`, `eating_out`, `transport`, `bills`, `subscriptions`, `household`, `health`, `other`, `daily_usage`, `personal_care`, `work_tools`, `fun`, `emergency`. New expenses accept only these; an unchanged imported category outside the list may be kept.
- Movement kinds: `expense`, `income`, `opening`, `savings_transfer`, `reconciliation_adjustment`.
- **Daily allowance:** start-of-day cash minus commitments, unfunded savings and remaining emergency reserve, divided by days left in the period. Flexible and emergency expenses count against it; bills and subscriptions default to fixed.
- **Bills:** bills and subscription templates; pay, waive or undo. A payment linked to a bill is removed through Undo on the bill.
- **Budget:** budget plans with savings and emergency targets, coffee limits, and per-category caps.
- **Day close:** records a snapshot for a day and advances the period's active date; idempotent by `operationId`.
- **Rollover:** closes the period into a successor period with reconciliation, carrying, generating or cancelling bills.

### Analytics

- `/analytics` has **Work** and **Money** tabs (`?tab=money`). Work ranges: 7d, 30d, 90d, ytd, all.
- Work: hours per day or week, time by project and task, timing rhythm, estimated vs actual, stale active projects, daily target.
- Money: daily spend against allowance, spend by category, need vs want, fixed bills load, comparison with the previous period.

### Agents

- `/agents`: bots grid, **Needs me**, Working and Pinned. On desktop the sidebar shows the bots grid and lists, and the page shows what needs attention and then **Working now**; on phone everything is on the page. Helpers are grouped under their job in both places (`src/ui/lib/working.ts`, one shared read with `family=1`).
- `/needs-me`, `/running` (Working), `/pinned`, `/bots`, `/items/$id` (thread or live Hermes chat). `/activity` is the activity feed.
- **`/completed`:** history of finished tasks, runs and jobs from synced sources over the last 30 days, filterable by project, source, state, delivery and date. Distinct from Work's `/done`.
- Qamra can chat with Hermes bots, manage jobs, and start or steer T3 threads. It cannot approve T3 Code permission requests.

### Quick create and navigation

- `N` (when not typing and no dialog is open) or the **+** button (top bar on desktop, floating button on phone) opens space-aware quick create: a task in Work (current project or Inbox; planned for today when opened from Today), an expense or movement in Money, an agent thread in Agents.
- `Cmd/Ctrl+K` opens the command palette.
- **Phone** (below 760 px): bottom bar with **Work, Money, Agents** (badge = Needs me count), **More**. More contains Analytics, Activity, Settings, Connections and a theme switch. A top-bar button opens the current space's navigation drawer.

### Recurring tasks

- **On main (PR #6 merged):** completing a recurring task creates a **new** todo task, as EGA House did. The completed task stays done.
  - Stored shape: `{ rule, anchorDate, timezone, nextOccurrenceDate }`, plus `lastGeneratedAt` on the completed task after it generates.
  - Rules: `daily`, `weekdays`, `weekly:sunday` … `weekly:saturday`, `monthly:day-of-month` (clamps to month end, keeps the anchor day afterwards).
  - The new task is due on the first occurrence **after the completion day in the recurrence's own time zone**. It copies project, goal, title, description, priority and estimate; `planned_for_date` is null; subtasks are not copied.
  - Runs for `PATCH /api/native/tasks/:id` and for timer stop/switch with outcome `done`, in the same `db.batch()`. Every statement re-checks the stored row. Completing an already generated task again creates nothing. If a task with the same project, title, goal and due date exists, none is inserted.
  - Rows show the rule; the drawer sets, changes or removes it through the PATCH field `recurrence` (`null` removes it).
- Tests: `test/recurrence.test.ts`.

### Other fixes only in PR #6

- Quick expense keeps its booking date after a save attempt until success, so a retry across midnight reuses the same idempotency key.
- Today disables date arrows and quick-add until the date is known.
- Enter during IME composition does not pick a project in quick create.
- Timer buttons hide only for fine pointers, so they stay visible on wide touch screens.
- The task drawer keeps its draft if loading details fails and shows an error with Try again.

## 4. History

| PR | Status and SHA | Content |
| --- | --- | --- |
| #1 | Merged `1340b2d6da9860942a5fd74f404562987204f246` | Android-first PWA and VAPID Web Push |
| #2 | Merged `b8f682f6a49e2a57c2d788ece7ac06d4796b67fc` | Native projects and tasks, permanent D1 schema, EGA migration |
| #3 | Merged `0e6d055d5feeff83a852fa06db7c7b93eab142d3` | Native timer, Money, unified UI, migration safety |
| #4 | Merged `85948fc97a42b594b6b08e5788f0b09ec8db4a30` | Analytics with Work and Money tabs |
| #5 | Merged `7e507a3ff522097a8178d5b4619e9ac96211b9d3` | Work, Money and Agents spaces redesign; deployed as version `081d7f13-18dd-4c83-8550-cb5e2bde3e2d` |
| #6 | Merged as `ba9e272` (head `3d3bbb5`) | Five review fixes, recurring tasks, restore fix, nightly backup |

## 5. EGA House migration

- EGA House (`egawilldoit/Ega-House-Platform`) was the old Supabase app. It was left untouched as a **read-only fallback**. Qamra's D1 is now the record for work and money.
- Scripts in `scripts/migrate-ega/`:
  - `export-supabase.mjs`: read-only `psql` export using `DATABASE_URL` → `ega-export.json`.
  - `pre-import-report.mjs`: shows which projects merge or are created.
  - `convert-to-d1.mjs` (+ `lib.mjs`): validates and writes `import.sql` and `checksums.json`. Folds `task_recurrences` into `tasks.recurrence`.
  - `verify-d1.mjs`: compares D1 with the checksums and exits 1 on mismatch.
  - `restore-d1-backup.mjs`: reorders a D1 export so an empty database can load it.
- Import inserts use `INSERT OR IGNORE`. Do not reload `import.sql` now: it rebuilds `time_daily`, and its post-cutover guard aborts if native sessions or expenses exist outside the file.
- **Production import, 2026-12-29:**
  - 57 EGA projects: 16 merged into existing Qamra projects, 41 new; 82 projects in total.
  - 475 tasks, 11 recurrences, 4 subtasks.
  - 538 timer sessions (945.86 h), 278 `time_daily` rows.
  - 106 expenses. Period `5ffc149b-c668-48ec-9d95-a02056648391` had cash of 130,450 centimes (1,304.50 MAD).
  - `settings.ega_sync_enabled = 0`.
- Goals, notes, reviews and attachments were not migrated; the docs say to keep a full `pg_dump` archive.
- Possible test projects imported as-is, left for cleanup: **QA-TEST project**, **TEST ON THE PROD DB**, **test74**, **probe**.

## 6. Database migrations

**Never edit an applied migration.** Add a new numbered file and keep `src/db/` in sync. PR #6 adds no migration.

| File | What it does |
| --- | --- |
| `0000_init.sql` | Initial sync cache, settings, projects, plans and connections |
| `0001_seed.sql` | Creates the single settings row and the `ega`, `t3`, `hermes` connections |
| `0002_subagent_failures.sql` | Clears attention from failed T3 subagent runs |
| `0003_titles_and_projects.sql` | Shows titles by default, restarts sync, adds EGA backlog scope, removes finished subagent runs, adjusts outcome dates |
| `0004_chats_since.sql` | Sets a baseline chat read position so old answers are not marked new |
| `0005_push_notifications.sql` | Push subscriptions, dispatch deduplication, quiet hours |
| `0006_native_projects_tasks_money.sql` | Permanent native areas, project fields, tasks, sessions, time rollups, Money; adds `ega_sync_enabled` |
| `0007_ega_project_map_session_days.sql` | `ega_project_map`, `task_sessions.local_date`, archived project status backfill |
| `0008_timer_idempotency.sql` | `task_sessions.idempotency_key` (unique when present) and `revision` |
| `0009_timer_overlap_guard.sql` | Overlap triggers. **On insert, only ids starting with `ts_` are checked**, because imported EGA sessions keep UUIDs and may overlap. **Any update that changes start or end time is checked**, including imported sessions |
| `0010_analytics_daily_target.sql` | `settings.daily_target_minutes` |
| `0013_google_calendar.sql` | Google Calendar account, event cache and task links |
| `0014_calendar_feed.sql` | The private calendar link |
| `0015_task_times.sql` | Optional start and end of a task |

## 7. Workflow and deploy

### Who does what

- The coding bot works directly in `/workspace/Qamra`, runs checks, and opens PRs using the `EGAWILLDOIT_REPOS` token. `GH_TOKEN` gets a 403 on this repo.
- Push example, without printing the token:
  ```sh
  GH_TOKEN="$EGAWILLDOIT_REPOS" git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push -u origin <branch>
  ```
  Use `GH_TOKEN="$EGAWILLDOIT_REPOS" gh …` for GitHub CLI.
- Commits have used `-c user.name="Abdelilah Mortaki" -c user.email="abdelilah@users.noreply.github.com"`.
- The owner's server agent, in `/home/ubuntu/Qamra`, reviews CodeRabbit findings, merges, applies migrations, deploys, and ran the import.
- `wrangler.local.jsonc` is not in git; copy it from `wrangler.example.jsonc`. Backups are stored in `/home/ubuntu/qamra-backups`.

### Local commands

```sh
pnpm install
pnpm typecheck
pnpm test            # all tests; one file: node --import ./test/resolve.mjs --test test/recurrence.test.ts
pnpm build

# Local database and dev servers. package.json has no dev script; these are the direct tool commands.
pnpm exec wrangler d1 migrations apply qamra --local --config wrangler.local.jsonc
pnpm exec wrangler dev --config wrangler.local.jsonc
pnpm exec vite       # client only, with Vite live reload
```

- Wrangler keeps local D1 in `.wrangler/state/`. For a throwaway database, pass `--persist-to` to `d1 execute` and `d1 migrations apply`.
- The Worker has **no local authentication bypass**: without a valid Access JWT it returns 403 or 401. Tests are the practical way to exercise routes locally.

### Deploy (server agent)

```sh
cd /home/ubuntu/Qamra
pnpm install --frozen-lockfile &&
  pnpm typecheck && pnpm test && pnpm build &&
  pnpm exec wrangler d1 migrations apply qamra --remote --config wrangler.local.jsonc &&
  pnpm exec wrangler deploy --config wrangler.local.jsonc
```

- Rollback code: `pnpm exec wrangler rollback --config wrangler.local.jsonc`. Data: D1 Time Travel (7 days on the free plan) or a backup below.

### Nightly backup [PR #6]

- `scripts/backup-d1.sh` exports remote D1 to `/home/ubuntu/qamra-backups/qamra-YYYYMMDD-HHMMSS.sql.gz`, mode 600, keeps the newest 30, and logs to `/home/ubuntu/qamra-backups/backup.log`. Failure exits non-zero. `QAMRA_REPO_DIR` and `QAMRA_BACKUP_DIR` override the paths.
- Documented crontab for `ubuntu`:
  ```cron
  CRON_TZ=Africa/Casablanca
  0 3 * * * /home/ubuntu/Qamra/scripts/backup-d1.sh
  ```
- **Ubuntu caveat:** default Ubuntu/Debian cron ignores `CRON_TZ` and uses the system time zone; only cronie honors it. Check `timedatectl`. A portable alternative is:
  ```cron
  0 * * * * [ "$(TZ=Africa/Casablanca date +\%H)" = "03" ] && /home/ubuntu/Qamra/scripts/backup-d1.sh
  ```

### Restore

```sh
umask 077
restore_dir=$(mktemp -d /tmp/qamra-restore-test.XXXXXX)
cd "$restore_dir"
set -e
# Use a checkout that contains PR #6 for /path/to/Qamra.
gunzip -c /path/to/qamra-YYYYMMDD-HHMMSS.sql.gz > backup.sql
node /path/to/Qamra/scripts/migrate-ega/restore-d1-backup.mjs backup.sql --out restored.sql
/path/to/Qamra/node_modules/.bin/wrangler d1 execute qamra --local --config /path/to/Qamra/wrangler.local.jsonc --persist-to "$restore_dir/state" --file restored.sql -y
/path/to/Qamra/node_modules/.bin/wrangler d1 execute qamra --local --config /path/to/Qamra/wrangler.local.jsonc \
  --persist-to "$restore_dir/state" --command "SELECT COUNT(*) AS tasks FROM tasks; SELECT COUNT(*) AS movements FROM personal_expenses;"
```

- Use the same explicit fresh persistence directory for import and verification; a different working directory alone does not isolate Wrangler local state.
- **Main's** restore script emits `PRAGMA foreign_keys = OFF/ON`, which wrangler local D1 rejects. **PR #6** uses `PRAGMA defer_foreign_keys = TRUE` inside a transaction and clears `sqlite_sequence` before loading the dump's sequence rows. Verified locally by exporting, restoring into a fresh local D1, and comparing.
- The restore script also supports `--sqlite path/to.db`.

## 8. Rules and conventions

- Lean, free-first tools; stay within Cloudflare free limits.
- Write related changes atomically with `db.batch()`. Make conditional writes safe inside the batch itself, because a later statement still runs if an earlier one matched no rows. Use `lease_guard` or a condition copied into each statement.
- Give retryable creates an idempotency key. `src/ui/lib/idempotency.ts` reuses the key for an identical payload and makes a new one when the payload changes.
- Money is integer **centimes** (100 = 1.00 MAD). Never use floating-point money.
- Planning time zone: **Africa/Casablanca**.
- Keep exports, dumps and import SQL private (**0600**, start with `umask 077`) and out of git.
- **Supabase is read-only.** Do not write to EGA House or turn EGA sync back on without the owner's decision.
- Do not print secrets or personal data from the database.
- The owner likes **short explanations**.
- Design references: **roostmail.app** (loved), **Things 3**, **Bench**. See `DESIGN.md` and `PRODUCT.md`: phone first, WCAG 2.2 AA, 44 px targets, light and dark themes, never show invented data or a confident zero when data is unknown.

## 9. Known gaps and ideas

- Deploy PR #6 only during a separately authorized deployment (no new migration). Then confirm the 11 imported recurrences in remote D1:
  ```sh
  pnpm exec wrangler d1 execute qamra --remote --config wrangler.local.jsonc --command "SELECT COUNT(*) FROM tasks WHERE recurrence IS NOT NULL;"
  ```
  Once PR #6 is live, the count grows because completed tasks keep their JSON too. Count active schedules with `json_extract(recurrence, '$.lastGeneratedAt') IS NULL AND recurrence IS NOT NULL AND status NOT IN ('done','canceled') AND archived_at IS NULL`. The import did not copy EGA's `last_generated_at`.
- Fix the documented cron timezone for Ubuntu's default cron (section 7), install the cron job, and do a restore test on the server.
- Live click-through of **Work, Money, Agents and `/completed`** is unverified because Cloudflare Access blocks the server agent. The owner needs to check these.
- Clean up the possible test projects listed in section 5, after checking whether they hold tasks or time. The API archives projects; it has no route to delete them.
- **Legacy EGA code remains:** the EGA connector, the old EGA timer state (`plan_days.timer_*`), `EgaPlan` on Today, and the EGA timer in `src/ui/shell.tsx` were kept for the transition. They are hidden while `ega_sync_enabled = 0`, but UI defaults treat an unknown sync state as enabled. Can be removed once the owner no longer needs the fallback.
- Some imported tables are stored only: `routine_blocks`, `daily_work_blocks`, `task_dependencies`, `money_coffee_visits`, `money_import_adoptions` appear in `src/` only in `src/db/native.ts`. There is no separate coffee UI, by design.
- `src/ui/views/overview.tsx` is not imported by any other UI file.
- `README.md` and `PRODUCT.md` still describe EGA House as the live source of tasks, projects and the timer, which is outdated since the cutover.
- Migration and restore scripts write files with plain `writeFileSync` and do not set mode 0600; only `scripts/backup-d1.sh` enforces it. Use `umask 077` or harden those scripts.
- A recurring task whose stored recurrence is invalid generates nothing, silently. Recurrences can only be edited from the drawer; a newly created task needs a second save to add one.
- Drizzle generation reads only `src/db/schema.ts` (`drizzle.config.ts`), not `src/db/native.ts`; write new native migrations by hand and review generated SQL.
- T3 Code does not issue renewable access, so it must be reconnected in Settings → Connections when access expires.

## Astryx redesign execution

See [ASTRYX-MIGRATION.md](ASTRYX-MIGRATION.md) for the live inventory. The phase 0
branch introduces the static Qamra theme (Astryx Neutral with teal accent), shared
button and icon-button adapters and a disposable, local-only Playwright harness.
The runner builds the real Vite client, applies migrations only to a fresh local
D1, seeds synthetic projects/tasks/sessions/money/agent cache, and serves the
actual Worker on 127.0.0.1. Its local auth flag is generated only in ignored
`.wrangler/e2e/.dev.vars`, with fail-closed origin and Access-configuration
guards. The repository workflow runs tests and never deploys.
