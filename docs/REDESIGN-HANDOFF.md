# Qamra redesign handoff

This is the non-sensitive redesign-specific handoff. The legacy operational
handoff remains unchanged; see the [migration inventory](ASTRYX-MIGRATION.md)
for evidence and remaining UI work.

## Phase 0 (merged)

Static Astryx Neutral-derived teal theme, shared button adapters, synthetic
local D1 browser harness, and CI with no deployment step.

## Phase 1

Native task views/counts and Work analytics use the same archived-aware
predicates. An empty loaded list is not replaced by a partial-source error.
The health popover names sources and affected scopes; the phone overlay is
bounded to the viewport. Today and work-list headers use Astryx; other legacy
view components remain tracked in the inventory. No schema migration or
production change. All four viewport/theme combinations pass the layout
checks. Initial-load performance remains a Phase 9 target.

### Phase 1 design inventory delta

| UI | Astryx components | Status |
|---|---|---|
| Shared page and section headers | Heading, Text, Badge | Migrated |
| Shared empty and loading states | EmptyState, Skeleton | Migrated |
| Health panel | Popover, Heading, Text | Migrated |
| Today and work list | PageHeader, TextInput | Partial; rows and task editing remain |
| Other screens | Shared states and headers where used | Partial |

See upstream [Astryx](https://github.com/meta/astryx), [Things 3](https://culturedcode.com/things/support/articles/4001304/),
and [Core Web Vitals](https://web.dev/articles/vitals). Use semantic headings,
a readable list width, scope-aware empty states, and lab measurements.

The visual review caught a cropped adaptive sheet on Android. The anchored
popover and block-level copy keep the scope heading visible. Tests wait for
loaded content before capturing screenshots.

65 unit tests passed, typecheck and build passed, 8 browser cases passed in the
full matrix and the final four layout cases passed again with screenshot
readiness checks. All 24 screen audits reported zero serious/critical axe
findings. Astryx doctor: 15 passes, zero warnings/failures.

| Local lab | LCP ms | CLS | Longest task ms |
|---|---:|---:|---:|
| Desktop light | 2616 | .0046 | 76 |
| Desktop dark | 1344 | .0046 | 85 |
| Android light | 5552 | .0048 | 1607 |
| Android dark | 3644 | 0 | 732 |

Initial JS gzip 313.80 kB; CSS 69.89 kB. Local lab Android CPU throttled 4×.
The performance milestone is still open; these values are not production RUM.

### CodeRabbit follow-up

All nine inline review threads addressed: preserve cached source details during
refresh errors, announce changes when the popover is open, order scope reports
by observation time (ties retain the problem), show newly observed project
errors, use named size tokens and Astryx Stack/Text, and use the theme's
secondary text token for row metadata. Today now keys reads by the effective
planning date, independently of the selected historical date; counts report
the planning zone and refresh when the day changes. The added historical-date
test delays settings. Regression: 66 unit tests, typecheck and build, 8/8
browser cases and 24 axe checks with zero serious/critical issues. Final local
lab LCP 2352/1588 ms (desktop light/dark) and 2812/3444 ms (Android); CLS
approximately zero; longest tasks 167/167/428/278 ms. Initial JS/CSS gzip
316.49/69.94 kB. Android local CPU/LCP targets remain a later optimization.

## Phase 2 — navigation

A single labelled workspace sidebar keeps Work, Money and Agents visible,
expands the current space, and shows a persistent Projects section. Collapsed
mode is remembered in this browser; project pins and recents also use
browser-local identifiers only. Archived projects are not offered. The phone
navigation uses the same structure in an Astryx Drawer. Breadcrumbs use
Astryx Breadcrumbs with real entity names; item routes have Back in the sticky shell header and the chat
can use the available content width. The task drawer also shows a breadcrumb
with its real title and originating view. Bots distinguish loading/error/empty.

Native task details are now managed by the validated `task` URL parameter
with an Astryx Drawer. Selecting a task pushes history; Back closes it;
direct links and reloads read the task from its own API. Closing a directly
opened link replaces its URL rather than navigating away. Keyboard sequences
and help ignore editable targets and dialogs.

Research: [TanStack search parameters](https://tanstack.com/router/latest/docs/guide/search-params)
for URL state; [Linear search](https://linear.app/docs/search) for the /
shortcut; [Linear favorites](https://linear.app/docs/favorites) for personal
sidebar shortcuts; [Astryx](https://github.com/meta/astryx) CLI reference for
Drawer, Breadcrumbs, Tooltip, Dialog and Stack. The native phone More menu
and some older navigation row primitives remain documented migration work.

Phase 2 final verification: 68 unit tests, typecheck, build, 12/12 real
browser matrix cases, and 30 axe audits with zero serious/critical findings.
New phase-specific screenshots capture every navigation surface in both themes;
previous phase screenshots remain historical evidence. Bot conversation
shows the synthetic environment's honest no-source state; no live message
was sent. Back remains visible in the shell after chat scroll; task breadcrumb
shows the originating view and actual title, and all three task entry points
were tested with links/history. Local lab (desktop light/dark LCP 5188/3716 ms,
Android 7732/4908 ms, CLS approximately zero; longest tasks 778/542/1441/1215
ms). Initial JS/CSS gzip 370.26/69.93 kB. The local speed targets are not met;
the final performance work remains open.

Phase 2 review follow-up: shared reactive project IDs keep both mounted
responsive sidebars synchronized, including breakpoint changes and persisted
pins. A saved task URL can reference a different parent after the task moves;
its breadcrumb uses the parent route's project query, not the task's current
project. Stop timer now uses a native Astryx Dialog on top of the native
task Drawer. The static centered layout compensates for the reset without
weakening CSP. The synthetic local browser tests start and stop through both
the task drawer and the global header, verify Escape closes only the nested
dialog, check breakpoint pin updates, and verify mismatched parent links.

Final review-fix verification: 68 unit tests, typecheck, build, 12/12 full
matrix browser cases, 34 accessibility audits with zero serious/critical
findings. Sixteen synthetic local timer requests succeeded (eight starts
and eight stops across the four environments); no real bot or production
interaction. Nested modal screenshots show centered, usable control on
desktop and Android. Local LCP desktop light/dark 1468/1360 ms, Android
4744/5236 ms, CLS 0, longest tasks 223/114/938/1215 ms. Initial JS/CSS gzip
370.56/69.99 kB. Final performance targets still require optimization.

## Phase 3 — global search and commands

The native Astryx CommandPalette replaces the browser's bulk-loaded work
list. It is lazy-loaded and keeps recent entities only in this browser
session. A bounded authenticated GET search groups tasks, projects, expenses,
bots, sessions and pages; literal substring matching preserves wildcard characters, bindings are
parameterized, and archived/deleted/retired data is excluded. An exact
visible label is prioritized before project/status matches. Recent IDs are
reprojected by the server (maximum five) to respect archive and source-title
policy changes, rather than reusing stale labels. No schema migration.

Search results open actual task drawers, project or item routes, and the
selected expense with its period. The palette's action mode uses `>`:
New task/expense, Start or Switch timer, Stop timer, Today, Archive current
project (confirmation) and `>archive <project name>` for targeted archive.
Morning plan and shutdown belong to Phase 6. Existing timer and project
mutations retain their guards; the start picker uses an idempotent retry
key. The centered static styles preserve CSP and 44/48px search controls.

Research: [Astryx](https://github.com/meta/astryx) CommandPalette/SearchSource
native grouping and keyboard behavior; [Linear Search](https://linear.app/docs/search)
recent/command workflow; [TanStack Query cancellation](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation)
abort stale requests; [Cloudflare D1 indexes](https://developers.cloudflare.com/d1/best-practices/use-indexes/)
for query cost. Search returns at most eight results per group and debounces
requests; literal substring matching may scan matching tables, so a result limit is not
a guaranteed row-read bound. No new index until measurements justify it.
The synthetic workload is small; no claim about production D1 CPU or reads.

Phase 3 exact local proof: 70 unit tests, typecheck/build, 16/16 real browser
matrix cases and 38 accessibility audits with zero serious/critical issues.
Each viewport/theme found and opened an exact task, expense, bot and project;
keyboard selection, recent revalidation, modal actions and confirmed
disposable project archive were exercised. The search test also verified no
old all-items bulk preload. The final exact-command regression confirms
`>archive current project` remains an action rather than a project-name query.
Initial JS/CSS gzip 369.34/70.11 kB, palette separate 13.00 kB. Local LCP
desktop 1500/1396 ms, Android 3096/7860 ms; CLS near zero; longest tasks
226/227/683/1225 ms. The final speed target remains open. New phase-specific
screenshots preserve prior phase evidence; no production data or live bot send.

Phase 3 review follow-up: eight CodeRabbit findings addressed (command-only
short archive, bounded timer input, eligible/non-archived task search and
start guard, retry lifecycle, stale Stop state, canonical source visibility
and expense ranking). The real local D1 regression exposed its shorter LIKE
pattern limit; literal INSTR/LOWER matching now handles 120-character
queries including literal wildcards. A synthetic lost start response
followed by close/stop/reopen proves a fresh timer session is created.
Final local validation: typecheck, 73/73 unit tests, build, 16/16 browser
cases and 38 axe audits (zero serious/critical). Initial bundle gzip
369.37/70.11 kB and lazy search 13.00 kB. Local LCP desktop light/dark
1292/1340 ms, Android 4120/5748 ms; CLS 0.000001 or lower. Longest tasks
233/204/888/1157 ms respectively. Phase 9 performance target still open.

## Phase 4 — persistent timer and project Time

Start is always reachable in the top bar when idle (disabled until native
timer state is known). The same running-task name, elapsed clock and Stop
control live in the desktop header or a phone now-playing bar above primary
navigation; one Stop dialog is shared across both layouts and command
palette. The phone FAB and content padding clear the bar and safe area.
Task start/stop controls are visible without hover and are at least 44px on
phone. The existing Astryx picker now accepts a project scope and explicitly
switches a running timer when needed.

The authenticated timer overview accepts a validated optional projectId.
Project-only running/session/recent/task rollups and day/week totals use the
same current-task project attribution as time_daily. Global timer state is
kept separately, so running elsewhere is described rather than accidentally
added to this project's totals. History includes a bounded top-50 task
breakdown by all-time logged duration, while completed tasks remain in
history and never in Continue. Continue titles wrap; outcome labels share
the same task-status labels, with a specific no-change label. No migration.

Research: [Astryx](https://github.com/meta/astryx) Button and Dialog CLI
contracts (accessible label, focus, cancellation); [Toggl Track](https://support.toggl.com/en-us/article/track-end-user-guide-pcn5n4/)
keeps start/stop and manual time distinct; [TanStack Query keys](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys)
include the project parameter so scope caches cannot contaminate one another;
[Cloudflare D1 prepared statements](https://developers.cloudflare.com/d1/worker-api/prepared-statements/)
bind project IDs, and the [MDN safe-area guidance](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Environment_variables/Using)
keeps mobile buttons above the bottom inset. The rollups use bounded SQL
and existing session/project indexes; actual production D1 CPU not measured.
The existing manual-time Radix form remains a documented Phase 9 migration
gap. Phase 4 changes no schema or live data.

Phase 4 local verification: 74 unit tests, typecheck/build, all 20 real
browser cases and 46 axe scans with zero serious/critical findings. Four
new journeys exercised idle Start, project-scoped search/switch, persistent
running timer across pages/reload, safe-area bar position on phone, Stop,
history, and eligible Continue. Initial JS/CSS gzip 369.83/70.15 kB;
palette remains 13.00 kB. Local LCP desktop 2016/1476 ms, Android
9784/7784 ms; CLS at most 0.000001. Longest tasks desktop 143/122 ms,
Android 1814/1155 ms. Local cloud Android remains above the final
performance gate; measure CI and optimize in Phase 9. All writes were on
disposable local D1. Reviewed 12 screenshots across four viewport/themes.

Phase 4 review follow-up: all three CodeRabbit findings addressed. Regression
now measures effective ancestor opacity with pointer away, and tests an
eligible non-running task from a different project; real scoped response
confirmed empty. New timer display and task-breakdown layout use Astryx
Stack, StackItem, Text and Heading; labelled semantic regions preserve the
responsive placement. Phone nav, running bar, FAB and content clearances
derive from shared CSS dimensions and safe-area. Final local 74/74 units,
20/20 browser journeys and 46 clean axe audits; four theme/viewport screenshot
sets reviewed. JS/CSS gzip 371.30/70.25 kB, palette 12.14 kB. LCP desktop
1300/1900 ms, Android 6984/3972 ms; CLS near zero. Longest tasks
147/196/1016/632 ms. Performance gate remains Phase 9.

## Phase 5 — project hygiene without deletion

Project settings has an active/archived/all cleanup view, local search,
optional likely-test name filter (suggestion only), counts of open and
done tasks, tracked time, and bounded selection. The native Astryx
CheckboxInput, confirmation Dialog, Stack and text components
provide a single-step archive/restore preview and an explicit target
for merging one duplicate at a time. The Inbox is protected. Normal
sidebar, task lists, global search and pickers hide archived projects;
a deep-linked task can still identify its existing archived project.
New task creation/moves and source assignments reject archived targets.
Archive retains all task/session records; restore reopens the project.

The authenticated bounded bulk endpoint validates each project revision,
rejects duplicate IDs, and repeats its all-or-none guard inside D1 batch.
A durable receipt records the original request and the committed project revisions.
An exact retry with those unchanged revisions returns zero changed
and does not bump the projection revision. A subsequent conflicting edit
rejects it. Native project creation accepts an optional stable caller key;
an identical retry returns the same project even after edits to it, not a duplicate.
The immutable SHA-256 fingerprint rejects reuse with different create fields.

Merge guards source/target revisions, live status, distinct IDs and Inbox
protection inside one transaction. It moves all task IDs (including hidden
tasks), current source links/items, EGA identity mappings and routine/work
block project references, with task/session/work-block relationships intact.
A source legacy EGA primary ID moves into an empty target primary slot;
additional EGA identities remain in the map. Source archived, target
revision advanced, time_daily rebuilt in the same batch. Past agent
events/outcomes keep their original recorded project attribution. Restoring
the empty source is not an undo of the merge. A stale/repeated merge refuses
without data changes. Migration 0011_project_operation_receipts.sql adds
a durable receipt table; no actual production cleanup or writes.

Research: [Astryx](https://github.com/meta/astryx) CheckboxInput/Dialog
contract for explicit selection and preview; [Linear archives](https://linear.app/docs/delete-archive-issues)
retain a recoverable archive separate from active work; [Linear project docs](https://linear.app/docs/projects)
for project organization; [Cloudflare D1 SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/)
and [prepared statement binding](https://developers.cloudflare.com/d1/worker-api/prepared-statements/)
for guarded atomic updates. The batch uses JSON selection binding to
avoid one bind parameter per row. Actual production D1 CPU not measured.

Owner cleanup is still a separate action, never executed by these phases.
The read-only preview and exact-ID archive SQL are in REDESIGN-PLAN.md,
Phase 5. Back up first, inspect every returned row, archive only reviewed
IDs or use the new cleanup UI, then verify list/picker/time history.
If applying the SQL, atomically bump settings.projection_revision with
the archive so open clients refresh; prefer the authenticated cleanup API. Do
not infer deletion authority from a test-like name.

Phase 5 local verification: typecheck/build, 77 unit tests, all 24 real
browser cases and 50 axe audits with zero serious/critical. Unit tests
force a mid-merge SQLite trigger failure to prove task/source rollback,
exercise stale revisions, idempotent bulk replay and stable create identity,
and verify archived-task/session/work-block/source-identity preservation.
Browser tests use real local D1: archive two synthetic QA projects,
verify revision increases, Today/sidebar/picker/search exclusion,
restore, then merge a disposable project and read back the moved task.
12 phase-specific screenshots checked. Local LCP desktop 1160/1036 ms,
Android 2412/3348 ms; CLS near zero; longest 156/86/431/559 ms.
Initial JS/CSS gzip 371.77/70.26 kB, lazy project settings 7.61 kB.
No production cleanup; Phase 9 performance gate remains open.

Phase 5 pre-review hardening: the same stable project-creation retry helper
now serves Projects, the native project section and Project settings.
An actual local D1 commit with its HTTP response deliberately lost was
retried in the Projects form; exactly one project ID remained. Cancelling
the form resets the key for a new intent. Typecheck/build and 77 unit tests,
24/24 browser journeys, 50 clean axe audits, 12 screenshots rechecked.
JS/CSS gzip 371.86/70.26 kB; lazy settings 7.57 kB. Local LCP desktop
1024/1572 ms, Android 2632/4140 ms; longest 148/242/498/612 ms; CLS near zero.

Phase 5 review fixes: all nine inline findings addressed. The immutable
operation receipts solve retries after a rename/restore and prevent
incorrect acceptance after an intervening edit. Both source-link and
item assignments recheck active destination inside their transaction.
An existing archived-task link can be retained for a title edit, never
chosen as a new destination. Project state labels are supporting Text,
the confirmation height shares a CSS token, and unavailable selected
project names no longer misidentify a different project.
Final local verification: typecheck/build, 79/79 units, 24/24 browser
journeys and 50 clean axe audits; 12 screenshots reviewed again.
Desktop LCP light/dark 1508/1116 ms, Android 4512/3400 ms; near-zero CLS;
longest tasks 205/193/999/586 ms. These are constrained local timings.
Initial JS/CSS gzip 371.88/70.29 kB, lazy settings 7.58 kB.
Migration 0011 was applied only in local synthetic D1. Phase 6 uses 0012.

## Phase 6 — Daily plan, exclusive work lists

The current-day Work lists share one SQL CASE: Blocked, Someday, Today,
Upcoming, Inbox, Anytime. A task in progress or picked belongs to Today;
a deliberate future plan date preserves an older deadline but removes it
from the overdue decision queue. Undated focus pins remain Today;
Someday and Blocked outrank a plan. Completed tasks are separate.
Upcoming and Done group by local date; start and due dates are distinct.
Counts and analytics use the same classifier. Historical Today is
explicitly a view of currently associated tasks rather than a past
snapshot; saved day-plan receipt retains the selected task IDs.

Today has the Now card (true timer or first pick), 3–5 ordered picks,
Also today, overdue age groups with bounded single/bulk decisions,
This Evening, and collapsible Done. Captured tasks can be moved to Today,
Evening or Someday from Work lists or edited in the drawer. Blocked rows
show reason and Unblock, without Start. The timer refuses new blocked,
closed, archived or Someday tasks. Running timers remain stoppable.
Morning review guides overdue decisions, picks, and capacity. Capacity
is an estimate using saved meeting/break blocks in the 08:00–18:00
Casablanca window, not live calendar availability; unavailable is
explicit. Daily target is from settings. Shutdown is highlighted from
17:30 and can be manually completed earlier with decisions on every
unfinished pick, running timer stopped/logged, links to Money and Needs
me and a note. Anytime clears dates; an Inbox task returns to Inbox if
it has no project assignment. No automatic money writes or bot actions.

Migration 0012_daily_plan.sql adds task flags/ranks, day_plans, and
immutable task_plan_operations retry receipts. It must follow
0011_project_operation_receipts.sql. Existing migrations unchanged.
Bulk actions (maximum 50) and plan/shutdown saves use per-task revisions,
a date/revision guard and receipt in an atomic D1 batch. Done generates
the next recurrence within the batch; repeated operations do not repeat
completion. Exact task-create retry returns the same ID after later edits,
including the inline capture and quick-create forms. No deployment or
remote migration.

Research and decisions:
- [Things lists](https://culturedcode.com/things/support/articles/4001304/)
  distinguish date-driven work from available and deferred ideas.
- [Things scheduling](https://culturedcode.com/things/support/articles/2803579/)
  separates start/planning date from an actual deadline.
- [Sunsama morning flow](https://help.sunsama.com/docs/getting-started/basics/daily-planning-the-basics/)
  checks workload before confirming a plan.
- [Sunsama shutdown](https://help.sunsama.com/docs/usage-guides/daily-highlights/)
  records reflection and unfinished-work decisions, not automatic work.
- [D1 batch limits](https://developers.cloudflare.com/d1/platform/limits/)
  permit an atomic bounded batch as one invocation query; no N+1 calls.
- [Astryx](https://astryx.atmeta.com/docs/styling) precompiled component
  layers must follow Tailwind reset/preflight. The earlier order allowed
  preflight to remove native button backgrounds and padding. Corrected
  the layer order without loosening CSP. Stepper, Dialog, Button, Text,
  Heading, Stack, CheckboxInput, TextInput, TextArea and lazy DateInput
  power the rituals. Selector's mobile popover became hidden after a
  reschedule, so the tested direct choice buttons are used instead.

Three review passes:
1. Correctness: disjoint lists, future plan versus overdue deadline,
   revision conflict and forced transaction rollback, recurring next
   occurrence exactly once, operation replay, timer exclusion and local
   midnight. Corrected seed fixture: future due dates must belong to
   available tasks, not only terminal/blocked tasks.
2. UX: mobile selector was unreliable, direct choice buttons fixed it;
   grouped lists have meaningful date names, compact confirmation and
   real button treatment, Done collapsed by default. All test data synthetic.
3. Code/performance/security: bound SQL, modest operation limit, no
   unapproved writes, DateInput dynamically loaded, static Astryx layer
   fix instead of weakened CSP. Worker production CPU not measured.

Phase 6 final local evidence: 85/85 unit tests, typecheck/build green,
28/28 real browser journeys (7 specs × four viewport/theme variants),
74 axe audits with zero serious/critical, all 24 new screenshots reviewed.
Local LCP desktop light/dark 928/860 ms, Android 3004/2660 ms; CLS near
zero; longest tasks 93/89/594/585 ms. Constrained Android timing remains
above the Phase 9 gate. Initial JS/CSS gzip 392.85/69.93 kB, lazy
DateInput 48.77 kB only requested for custom reschedule. No live writes.

Phase 6 CodeRabbit review: eleven minor findings addressed. Half-hour
timezone transitions retain exact wall-clock boundaries; Work-list dates
are reactive and the Today query distinguishes preview from actual day.
Moving a pick to evening clears both rank and date. Morning re-reviews
refresh retained picks after their own triage and remove deferred picks.
Shutdown preserves its exact submitted request across lost responses.
Concurrent exact bulk/plan/shutdown retries recheck the durable receipt
before rejecting a stale preflight. Timer start retry retires its key once
the running session is observed, and unavailable tasks cannot restart
while an existing running timer can still be stopped. Shared plan-dialog
width token and Astryx Stack wrappers; compact accessible pick-removal
icon avoids mobile label clipping. No production state touched.

Review-fix verification: 88/88 unit tests, all 28 browser journeys and
74 clean axe audits. The real local D1 smoke loses a timer-start HTTP
response, stops the observed session, then starts a fresh session; the
morning journey goes Back, triages a selected task, then confirms; the
shutdown journey loses a committed response and retries the identical
payload/operation ID. Local LCP desktop 1436/1680 ms, Android 3632/4160 ms;
CLS near zero; longest tasks 207/276/606/764 ms; constrained local machine.
Initial review-fix build JS/CSS gzip 393.18/69.96 kB, lazy DateInput 48.78 kB.
Final small pick-removal icon polish: typecheck and four daily-plan
browser variants passed again, 24 axe audits clean; all new ritual
screenshots regenerated. Final JS/CSS gzip 393.19/69.96 kB.
