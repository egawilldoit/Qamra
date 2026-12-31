# Qamra UX redesign plan and implementation prompt

Written 2026-12-30. Planning only: nothing here has been implemented, and no PR was opened for it.

**Code baseline.** PR #6 is merged: `main` is `ba9e2729757401c9ce347591d4f8427bb9419961` ("Merge pull request #6"). `main` and the PR #6 branch (`3d3bbb5`) have the same code, so "main plus PR #6" is just current `main`. The latest migration is `0010_analytics_daily_target.sql`, so new migrations start at `0011`.

**Handoff doc.** `docs/HANDOFF.md` is not on `main`. It is on the open docs PR #7, branch `docs/handoff`. Its header still says PR #6 is open, which is out of date. Where this plan and the handoff disagree, this plan and the code win.

**Evidence.** The 30 screenshots in `/workspace/qamra-shots/live-review/` were checked against the code. File paths below are real paths in the repo.

---

## Part A. What is wrong, verified in code

| # | Problem seen live | Where it comes from | Verified |
| --- | --- | --- | --- |
| 1 | Today is a flat list of 34 tasks: overdue since Sep/Oct, test tasks and current work mixed | `src/ui/views/today.tsx` renders one `<ul aria-label="Today's tasks">` of `openTasks`. `GET /api/native/today` in `src/worker/routes/native.ts` includes any open task that is focus-pinned, in progress, planned on or before the date, or due on or before the date. There is no overdue group, no picks and no project grouping. | Yes |
| 1b | Anytime overlaps Today | `GET /api/native/tasks?view=anytime` in `src/worker/routes/native.ts`: status in todo/in_progress/review, not Inbox, planned null or ≤ today. Today uses the same planned ≤ today rule, so most Anytime rows also appear in Today (screenshot: "shipping more on dec 30" in both). | Yes |
| 2 | Ctrl+K finds pages, projects and sessions, not tasks | `src/ui/components/palette.tsx`: `PAGES`, native and cached projects, and `useItems({ view: 'all' })` (synced items only). It never queries `/api/native/tasks`. Placeholder: "Jump to a page, project, or session…". | Yes |
| 3 | "Data may be incomplete: Partial 1" on unrelated pages; it replaces content on the project Agents tab and `/needs-me`, while the app says "All clear" | `CoverageNote` in `src/ui/components/states.tsx` prints counts such as "Partial 1". It is rendered by `today.tsx`, `agents.tsx`, `items.tsx`, `completed.tsx`, `activity.tsx`, `bots.tsx` and `projects.tsx` (list and Agents tab). `resolveEmpty` in the same file returns `partial`, and `EmptyState` then shows "Data is incomplete." with a Connections button instead of the list. The top bar `ConnectionHealth` in `src/ui/shell.tsx` says "N connections healthy" from connection state only, ignoring partial scopes. | Yes |
| 4 | Icon-only rail; generic breadcrumbs; sidebar swaps per space; chat has no back button, narrow column, "No bots connected yet" flash | Rail: `SpaceRail` in `src/ui/components/sidebar.tsx` (aria-labels only). Breadcrumb in `src/ui/shell.tsx` is two `<span>`s: `SPACE_LABEL[space] / pageTitle`, so a project reads "Work / Project" and `/agents` reads "Agents / Agents". `SpaceSidebar` renders a different sidebar per space. `src/ui/views/item-page.tsx` renders `ItemDetail` with no back control. Chat width is `max-w-[760px]` in `src/ui/views/item.tsx`. The sidebar shows "No bots connected yet" whenever `bots.length === 0` (`src/ui/components/sidebar.tsx`), including while bots are still loading. | Yes |
| 5 | Test and junk projects clutter the sidebar, pickers and Today; "PROJECTS (69)" and "All" go to the same page | Both links in `src/ui/components/sidebar.tsx` point to `/projects`. The sidebar lists the first 8 active projects by the API order. Project archive exists (`PATCH /api/native/projects/:id` with `status: "archived"`, and Archive/Restore in `src/ui/views/project-settings.tsx`), but there is no merge and no bulk cleanup. | Yes |
| 6 | Timer Start only on hover; no persistent now-playing when idle; project Time tab shows global totals and history; raw `in_progress`; Continue truncated and offers completed tasks | Row timer wrapper in `src/ui/components/work-tasks.tsx` uses `pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100`. `NativeTimerMark` in `src/ui/components/timer.tsx` is shown in the top bar only while a timer runs (`src/ui/shell.tsx`). `NativeTimerPanel` takes `availableTasks` but no project id, and `GET /api/native/timer` computes today/week totals, recent sessions and `byProject` globally. `recentTasks` excludes only `canceled`, so done tasks appear. Session outcome is printed raw (`s.outcome`). | Yes |
| 7 | Inconsistent numbers and terms | Blocked: counts query in `native.ts` filters `t.archived_at IS NULL`; analytics in `src/worker/routes/analytics.ts` counts `status = 'blocked'` with no archived filter. Budget (`src/ui/views/money.tsx`) lists `money_category_caps`; Money analytics (`analytics.ts`) also shows `money_budget_plans.allocations`, labelled "allocation". Labels: "Safe to spend", "Today left" (`money.tsx`, `money-card.tsx`), "Money left" (`today.tsx`). Project summary appends `' tracked'` after `formatTracked()`, which already ends in "tracked" (`src/ui/components/native.tsx`, `src/ui/views/projects.tsx`). Bills show "due Dec 15" with no overdue state. The "Close month" section leads with "Close day Dec 29". `BarChart` in `src/ui/views/analytics.tsx` draws bars and x labels but no y-axis. | Yes |
| 8 | Agents lands empty; `/completed` noise; `/activity` 1161 unread; Done vs Completed; blocked rows lack the reason but offer Start | Desktop `AgentsView` in `src/ui/views/agents.tsx` shows "Nothing needs you" when empty. `/completed` (`src/ui/views/completed.tsx`) lists every outcome; "End time not reported" comes from `src/ui/components/history.tsx`. `/activity` (`src/ui/views/activity.tsx`) shows the unread count and Mark read. Work `/done` lists native done tasks with no completion date. Blocked rows show only the word "Blocked" (`work-tasks.tsx`) and the row timer button. | Yes |
| 9 | Visual issues | Upcoming header: `src/ui/views/work-list.tsx` header layout. Widths: Today and lists `max-w-[780px]`, projects `max-w-[820px]`/`840px`, Money `920px`, Agents `860px`, shell `1160px`. Metadata uses `text-ink-soft` and small sizes. Spending (`money.tsx`) is one flat `<ul>` with edit and delete buttons on every row, plus the inline `CompactExpenseEntry` and the top-bar "Add expense". The search hint is hard-coded "⌘K" in `shell.tsx`. | Mostly; the Upcoming overlap is visible in the screenshot, and the header markup should be checked in the browser |

---

## Part B. Design direction

- **One calm workspace.** Things 3 for lists and the Logbook, roostmail.app for quiet density, Linear for palette and breadcrumbs, Bench for the bots grid, Sunsama/Akiflow for the morning plan and shutdown.
- **Every list has one meaning.** A task appears in exactly one of Inbox, Today, Upcoming, Anytime, Someday, Blocked.
- **Today is a plan, not a dump.** Few chosen tasks, a visible timer, and a clear place to decide old tasks.
- **Navigation stays put.** One labelled sidebar, clickable breadcrumbs, back on detail pages, shareable task links.
- **Honest status.** One data-health area that names the source, and never replaces content that loaded.
- **Short words.** One glossary for Money and counts.

### Target information architecture

| Space | View | Purpose | Change |
| --- | --- | --- | --- |
| Work | **Today** (`/`) | Today's plan: Now, picks, overdue triage, evening, done today | Redesign |
| Work | **Inbox** | Unsorted captures | Keep; process into a project or a date |
| Work | **Upcoming** | Planned or due after today, grouped by day/week | Keep, group by date |
| Work | **Anytime** | Open project tasks with no date and no deferral, ready to do | Redefine: exclude anything in Today |
| Work | **Someday** | Parked tasks (`someday = 1`) | New |
| Work | **Blocked** | Blocked tasks, showing the reason | Keep, show reason |
| Work | **Logbook** (`/logbook`) | Done tasks, completed agent runs and activity, grouped by day, with filters | Replaces Work Done, Agents Completed runs, and Activity |
| Work | Projects | Areas and projects; project page tabs Tasks, Agents, Time | Keep; add archive and merge |
| Money | Overview, Spending, Bills, Budget, **Close day** | Money | Rename "Close month" to "Close day"; month rollover is a section inside it |
| Agents | **Agents** (`/agents`) | Needs me, Working, bots grid | Landing always shows these, even when empty |
| Agents | Needs me, Working, Pinned, Bots & jobs | Lists | Keep |
| System | Settings, Connections | Settings | Keep |

Redirects, so old links keep working: `/done` → `/logbook?type=tasks`, `/completed` → `/logbook?type=runs`, `/activity` → `/logbook?type=activity`.

---

## Part C. Phases

Each phase is one PR, shippable on its own. Order matters: later phases build on earlier ones.

### Phase 1 — Foundations: layout, visual system, counts, data health

**Goal.** Fix the frame before changing the content: readable layout, one count source, honest status.

**Changes**
- **Layout width.** In `src/ui/shell.tsx`, keep the `1160px` main cap but stop inner pages from narrowing further: replace per-view `max-w-[780px]`/`820px`/`840px`/`860px`/`920px` in `today.tsx`, `work-list.tsx`, `projects.tsx`, `agents.tsx`, `money.tsx` with one content width token. Lists may stay at a readable ~880px; analytics and Money tables may use the full width.
- **Page header.** Fix the Upcoming heading/description overlap in `src/ui/views/work-list.tsx` (header is a column: icon + title, description below). Use one `PageHeader` (`src/ui/components/section.tsx`) everywhere.
- **Type and contrast.** In `src/ui/styles.css`, define tokens for metadata (`--ink-muted`) with at least 4.5:1 contrast in light and dark, and keep the 12/13/15/18/22 scale. Metadata on rows: 13px, muted, never below 12px.
- **Shortcut hints.** Add `src/ui/lib/platform.ts` with `isApplePlatform()`; show "⌘K" only on Apple platforms and "Ctrl K" elsewhere. Replace the hard-coded "⌘K" in `src/ui/shell.tsx`.
- **Single count source.** Add `GET /api/native/counts` (or extend `/api/native/tasks/counts`) returning inbox, today, upcoming, anytime, blocked, doneToday (add someday in Phase 6), each with the same predicates the list endpoints use. Sidebar (`src/ui/components/sidebar.tsx`), list headers and analytics "Tasks blocked now" all read it. Analytics blocked count must exclude archived tasks, matching the sidebar.
- **Data health.** Replace `CoverageNote` banners with one `DataHealth` control in the top bar (`src/ui/shell.tsx`), next to `ConnectionHealth`, merging both into one indicator. It lists each source and scope with plain words ("T3 Code: recently finished threads are partial"). Pages show at most a small inline note when **their own** data is affected. `resolveEmpty` must not turn a loaded empty list into "Data is incomplete"; show the normal empty state plus the scoped note.
- **Copy fixes.** Remove the duplicated "tracked" in `src/ui/views/projects.tsx` (line with `formatTracked(...) + ' tracked'`).

**Data/API.** No migration. New or extended counts endpoint only.

**Acceptance**
- No page shows "Data may be incomplete: Partial N". A partial T3 scope appears only in the top-bar health panel, naming T3 Code.
- `/needs-me` and the project Agents tab show their content or a normal empty state, never a Connections wall caused only by a partial scope.
- Blocked count is identical in the sidebar, the Blocked page header and Work analytics.
- Upcoming title and description do not overlap at 1440px or 390px.
- Search hint reads Ctrl K on Linux/Windows/Android and ⌘K on macOS.

**Tests.** Counts endpoint matches each list's total, including an archived blocked task. `resolveEmpty` with a partial scope and zero rows returns the empty state. Platform hint helper.

**Screenshots.** Today, Upcoming, /needs-me, project Agents tab, Work analytics, at 1440 and 390.

### Phase 2 — Navigation

**Goal.** Always know where you are and how to get back.

**Changes**
- **Labelled sidebar.** Merge `SpaceRail` and `SpaceSidebar` (`src/ui/components/sidebar.tsx`, `src/ui/shell.tsx`) into one sidebar with text labels. Top: Work, Money, Agents as labelled sections or a segmented switch. Below: the current space's views, then Projects. The structure does not jump when switching spaces: space headers stay visible and expand. Collapsible to icons, remembered in `localStorage` via `src/ui/lib/flags.ts`.
- **Projects list.** Remove the duplicate "All" link. "Projects (N)" links to `/projects`. Show pinned/favourite projects first, then recent; hide archived.
- **Breadcrumbs.** Make them links: space → view → entity name (project name, bot name, task title). Use `routeTitle` in `src/ui/lib/spaces.ts` and load entity names from existing queries. `/agents` shows "Agents" once.
- **Back on detail pages.** `src/ui/views/item-page.tsx` and `src/ui/views/item.tsx`: a Back button that returns to the previous in-app page, falling back to `/agents`. Widen chat to the content width on desktop; full width on phone.
- **Bots loading.** Sidebar and Agents page show a skeleton while bots load, and "No bots connected yet" only after loading finishes with zero bots.
- **Task URLs.** `?task=` is already parsed in `src/ui/lib/search.ts` but unused. Wire the task drawer (`TaskDetailDialog` in `src/ui/components/work-tasks.tsx`) to it in `today.tsx`, `work-list.tsx` and `projects.tsx`, so `/today?task=<id>` opens that task and closing removes it. Browser Back closes the drawer.
- **Keyboard.** `?` opens a shortcut sheet. `G` then `T/I/U/A/P/M` jumps to views. `/` focuses search. Keep `N` and `Ctrl/Cmd+K`. Ignore shortcuts while typing or in dialogs, as `shell.tsx` already does for `N`.
- **Mobile.** Bottom bar stays Work, Money, Agents, More. Add the running timer to the bottom area (Phase 4). Phone drawer uses the same labelled structure.

**Data/API.** None.

**Acceptance**
- Sidebar shows labels; collapsing keeps icons with tooltips.
- Breadcrumbs are clickable and show real names.
- `/items/:id` has Back.
- Opening a task changes the URL; reloading that URL reopens the task.
- No "No bots connected yet" flash on reload.

**Tests.** Search parsing keeps `task`. Breadcrumb builder unit tests. Shortcut handler ignores inputs.

**Screenshots.** Each space's sidebar, a project page, an agent chat, an open task with URL visible, phone drawer.

### Phase 3 — Global search and command palette

**Goal.** Find anything by name and act on it.

**Changes**
- New `GET /api/search?q=` in a new `src/worker/routes/search.ts`, mounted in `src/worker/index.ts`. Returns grouped results: tasks (title, project, status), projects, expenses (label, merchant, category, amount), bots and sessions (synced `items`), pages. Use `LIKE` with escaped wildcards, as `/native/tasks?q=` already does; limit each group (for example 8) to stay within free-tier reads. Exclude archived projects and tasks unless asked.
- Rewrite `src/ui/components/palette.tsx`: debounced server search, grouped results, keyboard navigation, recent items when empty.
- Actions in the palette: New task, New expense, Start/Stop timer, Go to Today, Archive project. Add Plan morning and Start shutdown in Phase 6 when their flows exist. Prefix `>` shows actions only.
- Placeholder: "Search tasks, projects, expenses, bots…".

**Data/API.** New read-only endpoint. Optional later: indexes on `tasks.title` only if reads are high; measure first.

**Acceptance**
- Typing an exact task title finds that task and opens its drawer (`?task=`).
- Expenses and bots are found by name.
- Results arrive without loading every item into the browser.

**Tests.** Search route: exact title, partial, case, archived exclusion, wildcard escaping, group limits.

**Screenshots.** Palette empty, palette with a task title, actions mode.

### Phase 4 — Persistent timer and project Time tab

**Goal.** The timer is always visible and controllable.

**Changes**
- **Top bar timer.** In `src/ui/shell.tsx`, always show a timer control: when idle, "Start timer" opens a task picker (recent open tasks, search); when running, task name, elapsed time, Stop. Extend `NativeTimerMark` in `src/ui/components/timer.tsx`.
- **Mobile.** A slim now-playing bar above the bottom navigation while running; idle Start lives in the top bar.
- **Row buttons.** Show Start on rows without hover on desktop too (remove the `pointer-fine:opacity-0` hiding in `src/ui/components/work-tasks.tsx`), or show it as a quiet icon that is always visible. Touch already shows it.
- **Project Time tab.** Pass the project id to `NativeTimerPanel` (`src/ui/views/projects.tsx`). Add `projectId` to `GET /api/native/timer` in `src/worker/routes/timer.ts` and filter totals, sessions, recent tasks and by-task breakdown by that project. Label global numbers only on a global timer view.
- **Continue.** Exclude `done` tasks, scope to the project on the project page, and show full titles with wrapping or a tooltip.
- **Outcome labels.** Map outcomes through a label table (`in_progress` → "In progress"), reusing `STATUS_LABEL` in `src/ui/components/native.tsx`.

**Data/API.** Query parameter only; no migration.

**Acceptance**
- With no timer running, Start is reachable from the top bar on desktop and phone.
- Project Time tab totals and sessions belong to that project only.
- Continue never lists done tasks.
- No raw status strings.

**Tests.** Timer route filtered by project; recent tasks exclude done.

**Screenshots.** Top bar idle and running, phone now-playing, project Time tab.

### Phase 5 — Data hygiene: projects

**Goal.** Remove junk projects from navigation and pickers without losing data.

**Changes**
- **Cleanup screen.** In `src/ui/views/project-settings.tsx` (`/settings/projects`): list all projects with open/done counts and tracked time, multi-select, **Archive selected**, **Restore**, and **Merge into…**.
- **Merge API.** `POST /api/native/projects/:id/merge` with `{ targetId, revision? }`. In one `db.batch()`: move tasks, sessions' rollups, links and maps to the target, then archive the source. Rebuild `time_daily`. Refuse merging the Inbox or merging into itself or an archived target.
- **Hide archived everywhere.** Sidebar, pickers (`quick-create.tsx`, drawer project select), search, Today project labels still show the name but archived projects are not offered.
- **One-off SQL for the owner's server agent** (do not run it from the coding agent). First preview:
  ```sql
  SELECT id, name, status, archived,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS tasks
  FROM projects p
  WHERE lower(trim(name)) IN ('hhhhhh', 'test74', '~', 'qa-project alpha', 'qa-test',
                              'qa-test project', 'test on the prod db', 'probe')
     OR name LIKE 'rt17865%';
  ```
  Then archive only the reviewed ids:
  ```sql
  UPDATE projects
  SET archived = 1, status = 'archived', archived_at = CAST(unixepoch('subsec') * 1000 AS INTEGER),
      revision = revision + 1
  WHERE archived = 0 AND is_inbox = 0
    AND id IN (/* ids confirmed from the preview */);
  ```
  In the same atomic D1 batch, immediately after the guarded archive UPDATE,
  run `UPDATE settings SET projection_revision = projection_revision + 1 WHERE id = 1 AND changes() > 0;`
  to invalidate open clients’ cached project lists. Prefer the cleanup API.
  Take a backup first (`scripts/backup-d1.sh`). Names come from the live screenshots and earlier cleanup notes; confirm each row before updating. Prefer the cleanup screen if the owner wants to choose.

**Data/API.** Merge endpoint. Review identified durable retry receipts as required: migration `0011_project_operation_receipts.sql` records immutable create fingerprints and committed bulk-operation revisions.

**Acceptance**
- Archived projects disappear from sidebar, pickers and search, and can be restored.
- Merge moves all tasks and time to the target and archives the source, atomically.
- Junk projects no longer appear in Today rows once archived.

**Tests.** Merge moves tasks and keeps sessions; merge refuses Inbox; archive hides from lists.

**Screenshots.** Cleanup screen, sidebar after cleanup, project picker.

### Phase 6 — Work lists and Today as a daily plan

**Goal.** Today is the day's plan. Other lists have one meaning each.

**List definitions**
- **Precedence:** classify open, non-archived tasks once, in this order: Blocked, Someday, Today (including overdue triage), Upcoming, Inbox, Anytime. A task planned today but due tomorrow belongs to Today; an in-progress Inbox task belongs to Today.
- **Inbox:** open tasks in the Inbox project not already classified above.
- **Today:** tasks explicitly planned for today or earlier **and chosen for today**, plus in-progress tasks. Overdue tasks appear in the triage section, not mixed into the plan.
- **Upcoming:** planned or due after today, grouped by day.
- **Anytime:** open, not Inbox, no planned date, not someday, not deferred by a future start date.
- **Someday:** `someday = 1`.
- **Blocked:** status blocked, showing `blocked_reason`.

**Today layout**
1. **Now card:** running timer with task, elapsed, Stop; or the next pick with Start.
2. **Today's picks:** 3–5 tasks marked as picks, in order. "Add pick" from Anytime/Inbox.
3. **Also today:** other tasks planned for today.
4. **Overdue: decide (N):** tasks planned or due before today and still open, grouped by age. Each row and bulk selection: **Do today**, **Reschedule** (tomorrow, next week, pick date), **Someday**, **Drop** (cancel). Show project; flag likely test projects.
5. **This Evening:** tasks marked evening.
6. **Done today.**
7. **Morning plan** button (first visit of the day) and **Shutdown** button (from about 17:30, and at 18:00).

**Morning planning flow.** A short stepper: review overdue → pick 3–5 tasks → check calendar-free time estimate against the daily target → confirm. Stores the plan for the date.

**Shutdown review (18:00 Africa/Casablanca).** Steps: unfinished picks (move to tomorrow, Anytime, Someday, or done), log any running timer, close the money day (link), glance at Needs me, write a one-line note. Marks the day shut down.

**Changes**
- `src/ui/views/today.tsx`: new sections and components under `src/ui/components/today/`.
- `src/worker/routes/native.ts`: Today endpoint returns sections; list views updated; `POST /api/native/tasks/bulk` for triage actions with per-task revisions, atomic in `db.batch()`, idempotent by operation id.
- New views `/someday` and route entries in `src/ui/router.tsx`, sidebar, palette pages.
- Blocked rows show the reason and do not offer Start as the primary action; offer "Unblock".
- Done list moves to Logbook (Phase 8), but add completion date and day grouping now if Logbook comes later.

**Data/API.** Migration `0012_daily_plan.sql` (0011 reserved for Phase 5 durable receipts):
- `tasks.someday INTEGER NOT NULL DEFAULT 0`
- `tasks.evening INTEGER NOT NULL DEFAULT 0`
- `tasks.today_pick_date TEXT` and `tasks.today_pick_rank INTEGER` (pick for a given day)
- `day_plans(local_date PRIMARY KEY, planned_at, shutdown_at, note, revision)`

Never edit 0000–0010.

**Acceptance**
- Today shows sections; overdue tasks are only in "Overdue: decide" until chosen.
- A task in Today is not also listed in Anytime.
- Bulk triage updates all selected tasks or none.
- Someday tasks appear only in Someday.
- Morning plan and shutdown can be completed and are remembered for the day.
- Recurring tasks from PR #6 still generate the next occurrence when completed.

**Tests.** View predicates are disjoint. Bulk endpoint atomicity and idempotency. Day plan save. Time zone edges around midnight in Africa/Casablanca.

**Screenshots.** Today desktop and phone, overdue triage with selection, morning plan, shutdown, Someday, Anytime.

### Phase 7 — Money clarity

**Goal.** One vocabulary, clear states, grouped spending.

**Glossary (use everywhere)**
| Term | Meaning |
| --- | --- |
| Recorded cash | Cash recorded in the period |
| Safe to spend | Cash minus unpaid bills, unfunded savings and remaining emergency reserve |
| Left today | Today's allowance minus today's counted spending |
| Daily allowance | Safe amount divided by days left in the period |
| Category cap | Monthly limit set in Budget |
| Budget allocation | Planned amount per category from the budget plan |

Replace "Today left", "Money left" and unexplained "(2d)" with glossary terms and a short tooltip. Apply in `money.tsx`, `money-card.tsx`, `today.tsx`.

**Changes**
- **Bills.** Mark pending bills with due date before today as **Overdue** (Africa/Casablanca date). Sidebar Bills badge counts overdue separately.
- **Spending.** Group by day with day totals; filters for category, kind and text; row actions in an overflow menu instead of two icons on every row. One add entry: keep the inline quick entry or the top button, not both. Top-bar action in Money becomes "Add expense" only if the inline entry is removed; prefer the inline entry on Spending and the top button elsewhere.
- **Close day / Close month.** Rename the section to "Close day". Show daily close first with the date and missed days; put "Roll over to next period" (month close) in a separate card labelled "Close month".
- **Budget vs analytics.** Budget shows caps and allocations together, labelled. Analytics uses the same source and labels. If no caps exist, say so and link to Budget.

**Data/API.** No migration expected. Add `overdue` to obligation DTOs computed on the server.

**Acceptance**
- Same term means the same number on Today, Money overview and analytics.
- Dec 15 pending bill shows Overdue on Dec 30.
- Spending is grouped by day with totals.
- Only one add control per screen.
- Close day and Close month are clearly separate.

**Tests.** Overdue computation across dates; day grouping totals in centimes.

**Screenshots.** Overview, Spending, Bills, Budget, Close day, Money analytics.

### Phase 8 — Agents and Logbook

**Goal.** Agents opens on what matters; history is one quiet log.

**Changes**
- **Agents landing.** `src/ui/views/agents.tsx`: desktop and phone both show Needs me, Working, then the bots grid. Empty Needs me shows "Nothing needs you" plus Working and bots, not a blank page.
- **Noise.** In `/completed` and activity, collapse repeated runs with the same title and source within a day into one row "Independent code review × 12". Add a "Hide routine runs" filter for known routine titles (code review, title generation). Hide "End time not reported" unless expanded (`src/ui/components/history.tsx`).
- **Logbook.** New `src/ui/views/logbook.tsx` at `/logbook` with filters type (tasks, runs, activity), project, source, date. Group by day. Done tasks show completion date. Redirect old routes.
- **Unread.** Activity unread count excludes routine runs or is capped in display ("99+"); Mark read stays. Do not show 1161 as a badge.
- **Chat.** Back button and width from Phase 2; keep composer visible on phone.

**Data/API.** Optional read endpoint `GET /api/logbook` combining native done tasks and outcomes with paging. Keep reads bounded.

**Acceptance**
- `/agents` shows Needs me, Working and bots.
- Repeated runs collapse.
- `/done`, `/completed`, `/activity` redirect to Logbook with the right filter.

**Tests.** Grouping logic; redirects.

**Screenshots.** Agents landing, Logbook filters, collapsed runs.

### Phase 9 — Visual polish and mobile

**Goal.** Consistent, calm, phone-first finish.

**Changes**
- Density: row height about 44px on desktop, 48px on touch; consistent metadata order: project, status, priority, dates, checklist, repeat.
- Empty states with one action ("Add a task", "Plan today") in `states.tsx`.
- Mobile: safe areas, bottom bar plus timer bar, drawers full height, no horizontal scroll, 390px checks.
- Dark theme contrast check for muted text.
- Update `DESIGN.md` with the new IA and glossary.

**Acceptance.** No overlapping text, no faint metadata, consistent spacing across spaces.

**Screenshots.** All main views at 1440 and 390, light and dark.

---

## Part D. Implementation prompt (paste to the coding agent)

```text
You are implementing the Qamra UX redesign. Work in /workspace/Qamra, repo egawilldoit/Qamra.
Read docs/HANDOFF.md if present (it may only be on branch docs/handoff, PR #7) and this whole file.
Current main includes PR #6 (merge ba9e272). Latest migration is 0010.

Rules
- Free tier only: keep D1 reads/writes small and bounded; keep Worker CPU low. No paid services.
- Related writes go in one atomic db.batch(). A later statement still runs when an earlier UPDATE matched no rows, so repeat the condition inside each statement or use lease_guard.
- Retryable creates and bulk operations use idempotency keys.
- Money is integer centimes (100 = 1.00 MAD).
- Planning time zone is Africa/Casablanca.
- Never print secrets or personal data. Reference secret names only.
- Never edit applied migrations. Add new ones starting at 0011.
- Do not write to Supabase. Do not touch production, merge, or deploy. The owner's server agent reviews, merges, applies migrations and deploys.
- pnpm typecheck, pnpm test and pnpm build must pass before each PR.
- One PR per phase, in order, from the latest origin/main. Push with the EGAWILLDOIT_REPOS token:
  GH_TOKEN="$EGAWILLDOIT_REPOS" git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push -u origin <branch>
  GH_TOKEN="$EGAWILLDOIT_REPOS" gh pr create ...
- Keep explanations short.

Phases
1. Foundations: layout width, page headers, contrast tokens, platform shortcut hints, single counts source, one data-health indicator, "tracked tracked" fix.
2. Navigation: labelled stable sidebar, clickable breadcrumbs with real names, Back on detail pages, no bots-loading flash, task drawer in the URL (?task=), shortcuts.
3. Search: GET /api/search across tasks, projects, expenses, bots and sessions; palette with grouped results and actions.
4. Timer: persistent top-bar timer and mobile now-playing, always-visible row Start, project-scoped Time tab, Continue without done tasks, readable outcome labels.
5. Projects hygiene: cleanup screen with bulk archive and merge, hide archived projects everywhere. Provide the one-off SQL for the owner's agent; do not run it on production.
6. Today as a daily plan: Now card, picks, Overdue: decide with bulk actions, This Evening, Someday, disjoint Anytime, morning plan, 18:00 shutdown. Migration 0012_daily_plan.sql.
7. Money: glossary terms, overdue bills, Spending grouped by day with totals and filters, one add control, Close day vs Close month, Budget/analytics consistency.
8. Agents and Logbook: Agents landing shows Needs me, Working and bots; collapse routine runs; one Logbook with filters and redirects from /done, /completed, /activity.
9. Visual polish and mobile.

For each phase
- Follow the phase's changes, data/API notes, acceptance criteria and tests in Part C.
- Add or update tests for every behaviour change.
- Run pnpm typecheck, pnpm test, pnpm build.
- Review your diff for regressions: stale revisions, partial writes outside a batch, time zone edges, archived rows in counts, keyboard and screen-reader access.

Visual verification
- Build and run locally. The Worker requires a Cloudflare Access token, so if you cannot sign in locally, use component tests plus a static render, and say so.
- Capture screenshots at desktop 1440x900 and mobile 390x844 for every screen listed in the phase.
- Check light and dark themes for contrast.
- Compare against the problems in Part A.

Report back, per phase
- PR URL and full commit SHA.
- What changed, by file.
- Migrations added (or none).
- Test results for typecheck, test and build.
- Acceptance criteria: met or not, with evidence.
- Screenshots taken, and anything not verified.
- Follow-ups or decisions needed from the owner.
```
